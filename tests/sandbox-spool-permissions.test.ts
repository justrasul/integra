import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SandboxLimits, SpoolFileRef } from '@/platform/sandbox/contract';
import { FakeSandboxRunner } from '@/platform/sandbox/fake';
import {
  type ProcessOutcome,
  ProcessSandboxRunner,
  SandboxRequestError,
  sandboxProcesses,
} from '@/platform/sandbox/process';
import {
  createJobDir,
  RESULT_FILE,
  readSpoolFile,
  removeJobDir,
  SPOOL_DIR_MODE,
  SPOOL_FILE_MODE,
  spoolEntries,
  writeSpoolFile,
} from '@/platform/sandbox/spool';
import { ROOT, requires } from './support/requires';

// The process sandbox and the spool rules (docs/plans/stage-1.md §E.3 "Spool ownership" and "Here (no
// Docker)"; slice 1.1a). Needs root, for `unshare -n` and setpriv; elsewhere it prints why and skips,
// and in CI it runs under sudo (.github/workflows/ci.yml, step "Sandbox tests as root").
//
// Users of this file (each test file that starts a sandbox has its own, because the runner kills every
// process of its sandbox user when a job ends): sandbox 10011 (group 10011, the spool group), a
// worker-like user 10012 in the spool group, an outsider 10013, and 10014 for the real entry point.

const SANDBOX = 10011;
const WORKER_LIKE = 10012;
const OUTSIDER = 10013;
const ECHO_SANDBOX = 10014;
const PROBE = path.join(ROOT, 'tests', 'fixtures', 'sandbox', 'probe.py');

const LIMITS: SandboxLimits = {
  wallClockMs: 15_000,
  cpuSeconds: 5,
  memoryBytes: 256 * 1024 * 1024,
  maxFileBytes: 1024 * 1024,
  maxOpenFiles: 32,
  maxOutputBytes: 1024 * 1024,
  maxSegments: 100,
  maxSegmentChars: 100_000,
};

function refOf(name: string, bytes: Buffer): SpoolFileRef {
  return { name, sizeBytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
}

/** Runs a command as another user (setpriv, as root). */
/** Runs a command as another user (setpriv, as root), with the system PATH only. */
function as(uid: number, groups: number[] | 'none', cmd: string[]): number | null {
  const groupArgs = groups === 'none' ? ['--clear-groups'] : [`--groups=${groups.join(',')}`];
  const r = spawnSync('setpriv', [`--reuid=${uid}`, `--regid=${uid}`, ...groupArgs, '--', ...cmd], {
    stdio: 'ignore',
    timeout: 10_000,
    env: { PATH: '/usr/sbin:/usr/bin:/sbin:/bin' } as unknown as NodeJS.ProcessEnv,
  });
  return r.status;
}

describe.skipIf(!requires('root', 'unshare'))('process sandbox and spool, as root', () => {
  let base: string;
  let probe: ProcessSandboxRunner;
  let echo: ProcessSandboxRunner;
  const signal = new AbortController().signal;

  /** Starts the probe on a fresh job directory and returns what it reported; the directory is removed. */
  async function runProbe(
    name: string,
    limits: Partial<SandboxLimits> = {},
  ): Promise<{ outcome: ProcessOutcome; report: Record<string, unknown> | null }> {
    const dir = await createJobDir(probe.spoolRoot, randomUUID(), probe.gid);
    try {
      await writeSpoolFile(dir, 'probe.txt', name, probe.gid);
      const outcome = await probe.spawnEntry(dir, { ...LIMITS, ...limits }, signal);
      const read = await readSpoolFile(dir, RESULT_FILE, 1024 * 1024);
      return { outcome, report: read.kind === 'ok' ? JSON.parse(read.bytes.toString('utf8')) : null };
    } finally {
      await removeJobDir(dir);
    }
  }

  beforeAll(async () => {
    base = await mkdtemp(path.join(tmpdir(), 'tema-sandbox-'));
    // mkdtemp makes it 0700; the sandbox user must pass through it to reach its spool.
    await chmod(base, 0o711);
    probe = await ProcessSandboxRunner.create({
      baseDir: path.join(base, 'probe'),
      uid: SANDBOX,
      gid: SANDBOX,
      entryPoint: PROBE,
    });
    echo = await ProcessSandboxRunner.create({
      baseDir: path.join(base, 'echo'),
      uid: ECHO_SANDBOX,
      gid: ECHO_SANDBOX,
    });
  });

  afterAll(async () => {
    if (base) await rm(base, { recursive: true, force: true });
  });

  it('runs the entry point as the sandbox user: no groups, no capabilities, the limits, a clean environment', async () => {
    const { outcome, report } = await runProbe('identity');
    expect(outcome.exitCode).toBe(0);
    expect(report).toMatchObject({
      uid: SANDBOX,
      euid: SANDBOX,
      gid: SANDBOX,
      egid: SANDBOX,
      groups: [],
      isolated: 1,
      no_site: 1,
      env: ['HOME', 'LANG', 'LC_ALL', 'PATH', 'TZ'],
      umask: '0o7',
      rlimits: {
        as: [LIMITS.memoryBytes, LIMITS.memoryBytes],
        cpu: [LIMITS.cpuSeconds, LIMITS.cpuSeconds + 1],
        fsize: [LIMITS.maxFileBytes, LIMITS.maxFileBytes],
        nofile: [LIMITS.maxOpenFiles, LIMITS.maxOpenFiles],
        core: [0, 0],
      },
    });
    const status = (report as { status: Record<string, string> }).status;
    expect(status.NoNewPrivs).toBe('1');
    for (const set of ['CapInh', 'CapPrm', 'CapEff', 'CapBnd', 'CapAmb']) {
      expect(status[set], set).toMatch(/^0+$/);
    }
  });

  it('has no network: a TCP connect and a DNS lookup both fail, and only a loopback exists', async () => {
    const { report } = await runProbe('net');
    expect(report?.connect).not.toBe('connected');
    expect(report?.dns).not.toBe('resolved');
    expect(report?.interfaces).toEqual(['lo']);
  });

  it('keeps the spool modes: directories 2770 and files 0660 in the spool group, on both sides', async () => {
    const spoolRoot = await stat(probe.spoolRoot);
    expect(spoolRoot.mode & 0o7777).toBe(SPOOL_DIR_MODE);
    expect(spoolRoot.gid).toBe(SANDBOX);

    const dir = await createJobDir(probe.spoolRoot, randomUUID(), probe.gid);
    try {
      await writeSpoolFile(dir, 'probe.txt', 'spool', probe.gid);
      await writeSpoolFile(dir, 'input.txt', 'fictional input', probe.gid);
      for (const name of ['probe.txt', 'input.txt']) {
        const st = await stat(path.join(dir, name));
        expect(st.mode & 0o7777, name).toBe(SPOOL_FILE_MODE);
        expect(st.gid, name).toBe(SANDBOX);
      }
      const d = await stat(dir);
      expect(d.mode & 0o7777).toBe(SPOOL_DIR_MODE);
      expect(d.gid).toBe(SANDBOX);

      // The sandbox user reads the worker's input and writes a result and an artifact directory.
      const outcome = await probe.spawnEntry(dir, LIMITS, signal);
      expect(outcome.exitCode).toBe(0);
      const result = await stat(path.join(dir, RESULT_FILE));
      expect(result.uid).toBe(SANDBOX);
      expect(result.gid).toBe(SANDBOX);
      expect(result.mode & 0o7777).toBe(SPOOL_FILE_MODE);
      const artifacts = await stat(path.join(dir, 'artifacts'));
      expect(artifacts.mode & 0o7777).toBe(SPOOL_DIR_MODE);
      expect(artifacts.gid).toBe(SANDBOX);
      expect((await stat(path.join(dir, 'artifacts', 'page-1.bin'))).mode & 0o7777).toBe(SPOOL_FILE_MODE);

      // A user outside the spool group reads nothing; a non-root worker in the group reads the result
      // and deletes the whole job directory (§E.3, the sandbox-smoke test of slice 1.9, here).
      expect(as(OUTSIDER, 'none', ['cat', path.join(dir, RESULT_FILE)])).not.toBe(0);
      expect(as(OUTSIDER, 'none', ['ls', dir])).not.toBe(0);
      expect(as(WORKER_LIKE, [SANDBOX], ['cat', path.join(dir, RESULT_FILE)])).toBe(0);
      expect(as(WORKER_LIKE, [SANDBOX], ['rm', '-r', dir])).toBe(0);
      expect(existsSync(dir)).toBe(false);
    } finally {
      await removeJobDir(dir);
    }
  });

  it('cannot read or write a file outside the spool that its user has no right to', async () => {
    const secret = path.join(base, 'root-only.txt');
    await writeFile(secret, 'fictional secret', { mode: 0o600 });
    expect((await runProbe(`read ${secret}`)).report).toEqual({ read: 'EACCES' });
    expect((await runProbe(`read ${path.join(base, 'probe', 'spool', '..', '..')}`)).report).toEqual({
      read: 'EACCES',
    });
    expect((await runProbe(`write ${path.join(base, 'planted.txt')}`)).report).toEqual({ write: 'EACCES' });
    expect(existsSync(path.join(base, 'planted.txt'))).toBe(false);
  });

  it('cannot exceed its limits: address space, file size and open files', async () => {
    expect((await runProbe('memory')).report).toEqual({ allocated: 'MemoryError' });
    const big = (await runProbe('fsize', { maxFileBytes: 256 * 1024 })).report;
    expect(big).toMatchObject({ error: 'EFBIG', limit: 256 * 1024 });
    expect(big?.written as number).toBeLessThanOrEqual(256 * 1024);
    const files = (await runProbe('nofile', { maxOpenFiles: 16 })).report;
    expect(files).toMatchObject({ error: 'EMFILE' });
    expect(files?.opened as number).toBeLessThan(16);
  });

  it('is stopped by the CPU limit', async () => {
    const { outcome, report } = await runProbe('cpu', { cpuSeconds: 1, wallClockMs: 20_000 });
    expect(report).toBeNull();
    expect(outcome.signal).toBe('SIGXCPU');
    expect(outcome.timedOut).toBe(false);
  });

  it('is killed at the wall-clock timeout, whole process group included', async () => {
    const { outcome, report } = await runProbe('sleep', { wallClockMs: 1500 });
    expect(report).toBeNull();
    expect(outcome.timedOut).toBe(true);
    expect(outcome.signal).toBe('SIGKILL');
    expect(outcome.durationMs).toBeLessThan(1500 + 3000);
    expect(await sandboxProcesses(SANDBOX)).toEqual([]);
  });

  it('kills a process that left the group with setsid when the job ends', async () => {
    const { outcome, report } = await runProbe('stray');
    expect(outcome.exitCode).toBe(0);
    expect(typeof report?.child).toBe('number');
    expect(outcome.strays).toBeGreaterThanOrEqual(1);
    expect(await sandboxProcesses(SANDBOX)).toEqual([]);
  });

  it('maps what went wrong to the contract through run(), and leaves nothing in the spool', async () => {
    const task = (name: string, limits: Partial<SandboxLimits> = {}) => {
      const bytes = Buffer.from(name, 'utf8');
      return {
        kind: 'echo' as const,
        jobId: randomUUID(),
        input: { file: refOf('input.txt', bytes) },
        files: [{ name: 'input.txt', body: bytes }],
        limits: { ...LIMITS, ...limits },
        signal,
      };
    };
    expect(await probe.run(task('sleep', { wallClockMs: 1000 }))).toMatchObject({
      status: 'failed',
      reason: 'timeout',
    });
    expect(await probe.run(task('cpu', { cpuSeconds: 1 }))).toMatchObject({
      status: 'failed',
      reason: 'resource_limit',
    });
    expect(await probe.run(task('identity'))).toMatchObject({
      status: 'failed',
      reason: 'contract_violation',
    });
    expect(await spoolEntries(probe.spoolRoot)).toEqual([]);
  });

  it('runs the real entry point: echo returns the text as one chunk; bad input gives a code', async () => {
    const text = Buffer.from('Fictional proposal: a shared checklist for the night shift handover.', 'utf8');
    const ok = await echo.run({
      kind: 'echo',
      jobId: randomUUID(),
      input: { file: refOf('input.txt', text) },
      files: [{ name: 'input.txt', body: text }],
      limits: LIMITS,
      signal,
    });
    expect(ok.status).toBe('ok');
    if (ok.status === 'ok') {
      expect(ok.output.chunks).toHaveLength(1);
      expect(ok.output.chunks[0]?.text).toBe(text.toString('utf8'));
      expect(ok.output.parser).toBe('echo');
    }

    const latin1 = Buffer.from([0x66, 0xe9, 0xff]);
    expect(
      await echo.run({
        kind: 'echo',
        jobId: randomUUID(),
        input: { file: refOf('input.txt', latin1) },
        files: [{ name: 'input.txt', body: latin1 }],
        limits: LIMITS,
        signal,
      }),
    ).toMatchObject({ status: 'failed', reason: 'corrupt' });

    expect(
      await echo.run({
        kind: 'echo',
        jobId: randomUUID(),
        input: { file: refOf('input.txt', text) },
        files: [{ name: 'input.txt', body: text }],
        limits: { ...LIMITS, maxSegmentChars: 10 },
        signal,
      }),
    ).toMatchObject({ status: 'failed', reason: 'output_cap' });

    // The bytes handed over must be the bytes the input refers to.
    await expect(
      echo.run({
        kind: 'echo',
        jobId: randomUUID(),
        input: { file: refOf('input.txt', text) },
        files: [{ name: 'input.txt', body: Buffer.from('other bytes') }],
        limits: LIMITS,
        signal,
      }),
    ).rejects.toBeInstanceOf(SandboxRequestError);
    expect(await spoolEntries(echo.spoolRoot)).toEqual([]);
    expect(await readdir(path.join(base, 'echo'))).toEqual(['code', 'spool']);
  });
});

describe('FakeSandboxRunner', () => {
  const text = Buffer.from('fictional', 'utf8');
  const ref = refOf('input.txt', text);
  const output = {
    parser: 'echo',
    parserVersion: '1',
    pageCount: 1,
    flags: [],
    chunks: [
      {
        ordinal: 1,
        locator: { kind: 'typed' as const, paragraph: 1 },
        text: 'fictional',
        hidden: false,
        flags: [],
      },
    ],
  };
  const task = (limits: Partial<SandboxLimits> = {}) => ({
    kind: 'echo' as const,
    jobId: randomUUID(),
    input: { file: ref },
    files: [{ name: 'input.txt', body: text }],
    limits: { ...LIMITS, ...limits },
    signal: new AbortController().signal,
  });

  it('returns the fixture for the input hash, under the same caps as the real runners', async () => {
    const fake = new FakeSandboxRunner({ [ref.sha256]: { kind: 'echo', output } });
    expect(await fake.run(task())).toEqual({ status: 'ok', kind: 'echo', output });
    expect(await fake.run(task({ maxSegmentChars: 3 }))).toMatchObject({
      status: 'failed',
      reason: 'output_cap',
    });
    expect(fake.calls).toEqual([
      { kind: 'echo', sha256: ref.sha256 },
      { kind: 'echo', sha256: ref.sha256 },
    ]);
  });

  it('reports unsupported_type without a fixture and refuses a fixture that breaks the contract', async () => {
    expect(await new FakeSandboxRunner().run(task())).toMatchObject({
      status: 'failed',
      reason: 'unsupported_type',
    });
    expect(
      () =>
        new FakeSandboxRunner({
          // biome-ignore lint/suspicious/noExplicitAny: a fixture that breaks the contract on purpose
          [ref.sha256]: { kind: 'echo', output: { ...output, chunks: 'no' } as any },
        }),
    ).toThrow(/contract/);
  });
});
