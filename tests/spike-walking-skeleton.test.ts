import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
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
import {
  enqueueSpikeRecord,
  runSpikeExtract,
  runSpikeUnscore,
  SPIKE_ACTIONS,
  SPIKE_SANDBOX_LIMITS,
} from '../src/worker/jobs/spike-skeleton';
import {
  fictionalText,
  prepareSkeletonDatabase,
  reportProblems,
  runWalkingSkeleton,
  type SkeletonReport,
  toneClip,
} from '../src/worker/spike-skeleton';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';
import { expectAuditSameTx } from './support/audit-same-tx';
import { ROOT, requires } from './support/requires';

// THROWAWAY: the walking skeleton of slice 1.1a (docs/plans/stage-1.md), replaced by the real pipeline
// tests when slice 1.9 lands. One run of src/worker/spike-skeleton.ts on a test database: app → outbox →
// dispatcher → pg-boss → worker as tema_worker → process sandbox and FixedSttEngine → rows and audit
// entries by the worker → a second step through the outbox, with the worker killed between the steps.
// Needs root (the process sandbox's namespaces, mounts and setpriv); the CI check job runs it under sudo
// (.github/workflows/ci.yml, step "Sandbox tests as root"). The tone clip is generated in Node.
// A second block, which needs only the database, runs the same-transaction audit harness over the
// spike's three steps.

const LATENCY_RUNS = 5;
/** The sandbox users of this file (the spike CLI's worker uses 10021, see SPIKE_SANDBOX_UID). */
const PROBE_UID = 10022;
const WORKER_UID = 10023;

/** Context of a pipeline handler called directly (no pg-boss), as the worker builds it. */
function handlerContext(t: TestDatabase) {
  return {
    db: t.worker,
    jobs: new OutboxJobQueue(),
    clock: { now: () => new Date() },
    log: pino({ level: 'silent' }),
    jobId: randomUUID(),
    signal: new AbortController().signal,
  };
}

describe.skipIf(!requires('root', 'unshare'))('walking skeleton (slice 1.1a)', () => {
  let t: TestDatabase;
  let workDir: string;
  let report: SkeletonReport;

  beforeAll(async () => {
    t = await createTestDatabase();
    await prepareSkeletonDatabase(t.owner);
    workDir = await mkdtemp(path.join(tmpdir(), 'tema-skeleton-'));
    report = await runWalkingSkeleton({
      urls: t.urls,
      workDir,
      latencyRuns: LATENCY_RUNS,
      sandboxUid: WORKER_UID,
    });
    const l = report.latency;
    console.info(
      `walking skeleton dispatch latency (outbox insert to handler start, ${LATENCY_RUNS} runs): ` +
        `step 1 min ${l.extract.minMs} / median ${l.extract.medianMs} / max ${l.extract.maxMs} ms; ` +
        `step 2 min ${l.unscore.minMs} / median ${l.unscore.medianMs} / max ${l.unscore.maxMs} ms; ` +
        `dispatcher median ${report.breakdown.outboxToQueue.medianMs} ms, ` +
        `worker polling median ${report.breakdown.queueToHandler.medianMs} ms; ` +
        `pg-boss at the kill: step 1 ${report.queue.step1AtKill}`,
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
    // The kill came after pg-boss completed step 1, and no job was retried.
    expect(report.queue).toEqual({ step1AtKill: 'completed', notCompleted: 0, retried: 0 });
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
    const ctx = handlerContext(t);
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

  it('gives the sandbox no network: no IP route, no DNS, and no Unix socket of the host', async () => {
    // The worker's runner, configured the same way, with the probe as its entry point.
    const runner = await ProcessSandboxRunner.create({
      baseDir: path.join(workDir, 'probe'),
      uid: PROBE_UID,
      gid: PROBE_UID,
      entryPoint: path.join(ROOT, 'tests', 'fixtures', 'sandbox', 'probe.py'),
    });
    const probe = async (name: string, extra: Record<string, string> = {}) => {
      const dir = await createJobDir(runner.spoolRoot, randomUUID(), runner.gid);
      try {
        await writeSpoolFile(dir, 'probe.txt', name, runner.gid);
        for (const [file, body] of Object.entries(extra)) await writeSpoolFile(dir, file, body, runner.gid);
        const outcome = await runner.spawnEntry(dir, SPIKE_SANDBOX_LIMITS, new AbortController().signal);
        expect(outcome.exitCode).toBe(0);
        const read = await readSpoolFile(dir, RESULT_FILE, 64 * 1024);
        expect(read.kind).toBe('ok');
        return read.kind === 'ok' ? JSON.parse(read.bytes.toString('utf8')) : {};
      } finally {
        await removeJobDir(dir);
      }
    };
    try {
      const net = await probe('net');
      console.info(`sandbox network probe: ${JSON.stringify(net)}`);
      expect(net.connect).toBe('ENETUNREACH');
      expect(net.dns).toBe('gaierror');
      expect(net.interfaces).toEqual(['lo']);
      // Every Unix socket this machine has (the database's too, when it listens on one).
      const host = [
        ...new Set(
          (await readFile('/proc/net/unix', 'utf8'))
            .split('\n')
            .slice(1)
            .map((l) => l.trim().split(/\s+/)[7])
            .filter((p): p is string => Boolean(p)),
        ),
      ];
      const unix = await probe('unixhost', { 'hostsockets.txt': `${host.join('\n')}\n` });
      console.info(`sandbox Unix socket probe: ${unix.reached.length} of ${unix.total} host sockets reached`);
      expect(unix).toEqual({ total: host.length, reached: [] });
    } finally {
      await runner.close();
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

describe('walking skeleton: each step writes its audit entry in its own transaction (slice 1.1a)', () => {
  let t: TestDatabase;
  let objectsDir: string;
  const text = fictionalText(100);
  const echoOutput = (body: Buffer) => ({
    parser: 'echo',
    parserVersion: '1',
    pageCount: 1,
    flags: [],
    chunks: [
      {
        ordinal: 1,
        locator: { kind: 'typed' as const, paragraph: 1 },
        text: body.toString('utf8'),
        hidden: false,
        flags: [],
      },
    ],
  });

  beforeAll(async () => {
    t = await createTestDatabase();
    await prepareSkeletonDatabase(t.owner);
    objectsDir = await mkdtemp(path.join(tmpdir(), 'tema-skeleton-audit-'));
  }, 120_000);

  afterAll(async () => {
    await t?.close();
    if (objectsDir) await rm(objectsDir, { recursive: true, force: true });
  });

  it('the generated tone clip is a 2 s, 16 kHz, mono, 16-bit PCM WAV', () => {
    const clip = toneClip();
    expect(clip.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(clip.subarray(8, 16).toString('ascii')).toBe('WAVEfmt ');
    expect([
      clip.readUInt16LE(20),
      clip.readUInt16LE(22),
      clip.readUInt32LE(24),
      clip.readUInt16LE(34),
    ]).toEqual([1, 1, 16_000, 16]);
    expect(clip.readUInt32LE(40)).toBe(2 * 16_000 * 2);
    expect(clip.length).toBe(44 + 2 * 16_000 * 2);
    // Deterministic: the same bytes every time.
    expect(createHash('sha256').update(toneClip()).digest('hex')).toBe(
      createHash('sha256').update(clip).digest('hex'),
    );
  });

  it('enqueueSpikeRecord, runSpikeExtract and runSpikeUnscore fail without their audit entry and leave nothing', async () => {
    const store = await FsObjectStore.open(objectsDir);
    const count = (q: string) => async () => {
      const r = await sql<{ n: number }>`${sql.raw(q)}`.execute(t.owner);
      return r.rows[0]?.n ?? -1;
    };
    const recordsAndOutbox = count(
      'select ((select count(*) from spike.records) + (select count(*) from tema.job_outbox))::int as n',
    );
    const id = await expectAuditSameTx({
      owner: t.owner,
      action: SPIKE_ACTIONS.created.action,
      rows: recordsAndOutbox,
      act: () => enqueueSpikeRecord(t.app, store, { text, clip: toneClip() }),
    });

    const sha256 = createHash('sha256').update(text).digest('hex');
    const sandbox = new FakeSandboxRunner({ [sha256]: { kind: 'echo', output: echoOutput(text) } });
    const deps = { store, sandbox, stt: new FixedSttEngine() };
    const extracted = await expectAuditSameTx({
      owner: t.owner,
      action: SPIKE_ACTIONS.extracted.action,
      rows: count(
        `select ((select count(*) from spike.segments) + (select count(*) from tema.job_outbox)
                 + (select count(*) from spike.records where state <> 'new'))::int as n`,
      ),
      act: () => runSpikeExtract({ attachment_id: id, sha256, trigger: 'upload' }, handlerContext(t), deps),
    });
    expect(extracted).toEqual({ recordId: id, segments: 2 });

    const unscored = await expectAuditSameTx({
      owner: t.owner,
      action: SPIKE_ACTIONS.unscored.action,
      rows: count(`select count(*)::int as n from spike.records where state = 'unscored'`),
      act: () =>
        runSpikeUnscore({ topic_id: id, revision: 1, trigger: 'segments_changed' }, handlerContext(t)),
    });
    expect(unscored).toEqual({ recordId: id });
  });
});
