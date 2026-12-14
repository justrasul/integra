import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SandboxLimits, SpoolFileRef } from '@/platform/sandbox/contract';
import { FakeSandboxRunner } from '@/platform/sandbox/fake';
import {
  type ProcessOutcome,
  ProcessSandboxRunner,
  SandboxRequestError,
  SandboxUnavailableError,
  sandboxProcesses,
} from '@/platform/sandbox/process';
import {
  createJobDir,
  jobDirIdentity,
  RESULT_FILE,
  readSpoolFile,
  removeJobDir,
  SPOOL_DIR_MODE,
  SPOOL_FILE_MODE,
  SPOOL_ROOT_MODE,
  sameJobDir,
  spoolEntries,
  writeSpoolFile,
} from '@/platform/sandbox/spool';
import { ROOT, requires } from './support/requires';

// The process sandbox and the spool rules (docs/plans/stage-1.md §E.3 "Spool ownership" and "Here (no
// Docker)"; slice 1.1a and its review). Needs root, for the namespaces, the mounts and setpriv;
// elsewhere it prints why and skips, and in CI it runs under sudo (.github/workflows/ci.yml, step
// "Sandbox tests as root").
//
// Users of this file (a sandbox user belongs to one runner at a time: the runner locks it and kills its
// processes when a job ends): sandbox 10011 (group 10011, the spool group), a worker-like user 10012 in
// the spool group, an outsider 10013, 10014 for the real entry point, 10015 for the worker that dies
// mid-job, 10016 for the lock, 10017 for the deep trees.

const SANDBOX = 10011;
const WORKER_LIKE = 10012;
const OUTSIDER = 10013;
const ECHO_SANDBOX = 10014;
const HOLD_SANDBOX = 10015;
const LOCK_SANDBOX = 10016;
const DEEP_SANDBOX = 10017;
const PROBE = path.join(ROOT, 'tests', 'fixtures', 'sandbox', 'probe.py');
const HOLD_JOB = path.join(ROOT, 'tests', 'fixtures', 'sandbox', 'hold-job.ts');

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

/** Paths of the Unix sockets this machine has (the host's /proc/net/unix; abstract ones start with @). */
async function hostSocketPaths(): Promise<string[]> {
  const lines = (await readFile('/proc/net/unix', 'utf8')).split('\n').slice(1);
  const paths = lines.map((l) => l.trim().split(/\s+/)[7]).filter((p): p is string => Boolean(p));
  return [...new Set(paths)].slice(0, 512);
}

/** Waits until `probe` is true or `ms` passed; returns the last answer. */
async function eventually(probe: () => Promise<boolean>, ms = 3000): Promise<boolean> {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() > deadline) return false;
    await new Promise((r) => setTimeout(r, 50));
  }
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
    // Others may pass through (0711), so a world-readable file below it would be reachable without the
    // mount namespace; the tests below prove it is not.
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
    await probe?.close();
    await echo?.close();
    if (base) spawnSync('rm', ['-rf', '--one-file-system', '--', base]);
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
      env: ['HOME', 'LANG', 'LC_ALL', 'PATH', 'TMPDIR', 'TZ'],
      umask: '0o7',
      // Killed with the worker (PR_SET_PDEATHSIG), and inside its own root: the job is /job.
      pdeathsig: 9,
      cwd: '/',
      job_dir: '/job',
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

  it('has no IP network: a TCP connect and a DNS lookup both fail, and only a loopback exists', async () => {
    const { report } = await runProbe('net');
    expect(report?.connect).toBe('ENETUNREACH');
    expect(report?.dns).toBe('gaierror');
    expect(report?.interfaces).toEqual(['lo']);
  });

  it('reaches no Unix socket of the host: neither one the test opens for everyone nor any listed in /proc/net/unix', async () => {
    // A socket anyone may connect to, in a directory anyone may pass through (review of slice 1.1a:
    // `unshare -n` alone left such sockets, the database's among them, reachable).
    const dir = path.join(base, 'public');
    await mkdir(dir, { mode: 0o755 });
    await chmod(dir, 0o755);
    const socketPath = path.join(dir, 'open.sock');
    const server = net.createServer((c) => c.end());
    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    try {
      await chmod(socketPath, 0o777);
      // The socket works from outside the sandbox, so a refusal below is the sandbox's doing.
      await new Promise<void>((resolve, reject) => {
        const c = net.connect(socketPath, () => {
          c.destroy();
          resolve();
        });
        c.on('error', reject);
      });
      expect((await runProbe(`unix ${socketPath}`)).report).toEqual({ connect: 'ENOENT' });

      const host = await hostSocketPaths();
      expect(host).toContain(socketPath);
      const dirOf = await createJobDir(probe.spoolRoot, randomUUID(), probe.gid);
      try {
        await writeSpoolFile(dirOf, 'probe.txt', 'unixhost', probe.gid);
        await writeSpoolFile(dirOf, 'hostsockets.txt', `${host.join('\n')}\n`, probe.gid);
        await probe.spawnEntry(dirOf, LIMITS, signal);
        const read = await readSpoolFile(dirOf, RESULT_FILE, 1024 * 1024);
        expect(read.kind).toBe('ok');
        const report = read.kind === 'ok' ? JSON.parse(read.bytes.toString('utf8')) : null;
        expect(report.total).toBe(host.length);
        expect(report.reached).toEqual([]);
      } finally {
        await removeJobDir(dirOf);
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('cannot create a user namespace, sees only its own processes, and gets a fresh /tmp per job', async () => {
    // A new user namespace would hand back every capability inside it; a chrooted process may not
    // create one (unshare(2), EPERM).
    expect((await runProbe('userns')).report).toEqual({ newuser: 'EPERM' });
    expect((await runProbe('procview')).report).toEqual({
      pids: 1,
      self_only: true,
      init_visible: false,
      foreign: 0,
    });
    const name = `leak-${randomUUID()}`;
    expect((await runProbe(`tmpwrite ${name}`)).report).toEqual({
      '/tmp': 'written',
      '/dev/shm': 'written',
      '/var/tmp': 'ENOENT',
    });
    expect((await runProbe(`tmpread ${name}`)).report).toEqual({
      '/tmp': 'ENOENT',
      '/dev/shm': 'ENOENT',
      '/var/tmp': 'ENOENT',
    });
    for (const d of ['/tmp', '/dev/shm', '/var/tmp']) expect(existsSync(path.join(d, name)), d).toBe(false);
  });

  it('keeps the spool modes: the root 2750, job directories 2770 and files 0660 in the spool group, on both sides', async () => {
    const spoolRoot = await stat(probe.spoolRoot);
    expect(spoolRoot.mode & 0o7777).toBe(SPOOL_ROOT_MODE);
    expect(spoolRoot.gid).toBe(SANDBOX);
    // The spool group may not create, rename or remove anything in the root (review of slice 1.1a).
    expect(as(SANDBOX, 'none', ['touch', path.join(probe.spoolRoot, 'planted')])).not.toBe(0);
    expect(existsSync(path.join(probe.spoolRoot, 'planted'))).toBe(false);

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
      // and deletes everything the sandbox left in the job directory (§E.3, the sandbox-smoke test of
      // slice 1.9, here). The job directory itself is removed by the owner of the spool root.
      expect(as(OUTSIDER, 'none', ['cat', path.join(dir, RESULT_FILE)])).not.toBe(0);
      expect(as(OUTSIDER, 'none', ['ls', dir])).not.toBe(0);
      expect(as(WORKER_LIKE, [SANDBOX], ['cat', path.join(dir, RESULT_FILE)])).toBe(0);
      expect(as(WORKER_LIKE, [SANDBOX], ['find', dir, '-mindepth', '1', '-delete'])).toBe(0);
      expect(await readdir(dir)).toEqual([]);
    } finally {
      await removeJobDir(dir);
    }
  });

  it('sees no file of the host outside its own root, not even a world-readable one', async () => {
    const secret = path.join(base, 'root-only.txt');
    await writeFile(secret, 'fictional secret', { mode: 0o600 });
    // World-readable in a directory anyone may pass through: what a 0644 .env.local is (review of 1.1a).
    const visible = path.join(base, 'public-file', 'visible.txt');
    await mkdir(path.dirname(visible), { mode: 0o755 });
    await chmod(path.dirname(visible), 0o755);
    await writeFile(visible, 'fictional settings', { mode: 0o644 });
    expect(as(OUTSIDER, 'none', ['cat', visible])).toBe(0);
    expect((await runProbe(`read ${visible}`)).report).toEqual({ read: 'ENOENT' });
    expect((await runProbe(`read ${secret}`)).report).toEqual({ read: 'ENOENT' });
    expect((await runProbe(`write ${path.join(base, 'planted.txt')}`)).report).toEqual({ write: 'ENOENT' });
    expect(existsSync(path.join(base, 'planted.txt'))).toBe(false);
    // Its own root and its code are read-only; above its job directory it can change nothing.
    expect((await runProbe('write /planted.txt')).report).toEqual({ write: 'EROFS' });
    expect((await runProbe('write /code/planted.py')).report).toEqual({ write: 'EROFS' });
    const up = (await runProbe('parent')).report;
    expect(up?.plant).not.toBe('ok');
    expect(up?.rename).not.toBe('ok');
    expect(await spoolEntries(probe.spoolRoot)).toEqual([]);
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

  it('leaves nothing running when the worker dies mid-job, and a new runner sweeps what an earlier one left', async () => {
    const holdBase = path.join(base, 'hold');
    // A worker that runs a long job, killed with SIGKILL: its sandbox dies with it (PR_SET_PDEATHSIG).
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', HOLD_JOB, holdBase, String(HOLD_SANDBOX), PROBE],
      {
        cwd: ROOT,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    const exited = new Promise((resolve) => child.on('exit', resolve));
    let out = '';
    child.stdout.on('data', (b: Buffer) => {
      out += b.toString('utf8');
    });
    child.stderr.on('data', (b: Buffer) => {
      out += b.toString('utf8');
    });
    expect(await eventually(async () => out.includes('running'), 30_000), out).toBe(true);
    expect((await sandboxProcesses(HOLD_SANDBOX)).length).toBeGreaterThan(0);
    child.kill('SIGKILL');
    await exited;
    expect(await eventually(async () => (await sandboxProcesses(HOLD_SANDBOX)).length === 0)).toBe(true);

    // A process of the sandbox user that outlived its runner (here started by hand, in its own session).
    const stray = spawn(
      'setpriv',
      [`--reuid=${HOLD_SANDBOX}`, `--regid=${HOLD_SANDBOX}`, '--clear-groups', '--', 'sleep', '600'],
      { detached: true, stdio: 'ignore' },
    );
    stray.unref();
    expect(await eventually(async () => (await sandboxProcesses(HOLD_SANDBOX)).length > 0)).toBe(true);
    const next = await ProcessSandboxRunner.create({
      baseDir: holdBase,
      uid: HOLD_SANDBOX,
      gid: HOLD_SANDBOX,
      entryPoint: PROBE,
    });
    try {
      expect(await sandboxProcesses(HOLD_SANDBOX)).toEqual([]);
      expect(await spoolEntries(next.spoolRoot)).toEqual([]);
    } finally {
      await next.close();
    }
  }, 60_000);

  it('gives a sandbox user to one runner at a time and refuses a user that has an account', async () => {
    const first = await ProcessSandboxRunner.create({
      baseDir: path.join(base, 'lock-a'),
      uid: LOCK_SANDBOX,
      gid: LOCK_SANDBOX,
      entryPoint: PROBE,
    });
    try {
      await expect(
        ProcessSandboxRunner.create({
          baseDir: path.join(base, 'lock-b'),
          uid: LOCK_SANDBOX,
          gid: LOCK_SANDBOX,
          entryPoint: PROBE,
        }),
      ).rejects.toThrow(/another runner/);
    } finally {
      await first.close();
    }
    const again = await ProcessSandboxRunner.create({
      baseDir: path.join(base, 'lock-b'),
      uid: LOCK_SANDBOX,
      gid: LOCK_SANDBOX,
      entryPoint: PROBE,
    });
    await again.close();
    // 65534 is `nobody` on Debian and Ubuntu: a real account, whose processes the sweep would kill.
    await expect(
      ProcessSandboxRunner.create({
        baseDir: path.join(base, 'nobody'),
        uid: 65534,
        gid: 65534,
        entryPoint: PROBE,
      }),
    ).rejects.toBeInstanceOf(SandboxUnavailableError);
  });

  it('removes a job directory deeper than PATH_MAX, and a deep tree left in the spool does not block start-up', async () => {
    const deepBase = path.join(base, 'deep');
    const runner = await ProcessSandboxRunner.create({
      baseDir: deepBase,
      uid: DEEP_SANDBOX,
      gid: DEEP_SANDBOX,
      entryPoint: PROBE,
    });
    try {
      const bytes = Buffer.from('deep 3000', 'utf8');
      const result = await runner.run({
        kind: 'echo',
        jobId: randomUUID(),
        input: { file: refOf('input.txt', bytes) },
        files: [{ name: 'input.txt', body: bytes }],
        limits: LIMITS,
        signal,
      });
      // The probe's report is not a contract result; what matters is a result and an empty spool.
      expect(result).toMatchObject({ status: 'failed', reason: 'contract_violation' });
      expect(await spoolEntries(runner.spoolRoot)).toEqual([]);
    } finally {
      await runner.close();
    }
    // A tree deeper than PATH_MAX in the spool root, as a crashed run could leave it.
    const planted = path.join(deepBase, 'spool', 'left-behind');
    const r = spawnSync(
      'python3',
      [
        '-I',
        '-S',
        '-c',
        'import os,sys\nos.mkdir(sys.argv[1]); os.chdir(sys.argv[1])\nfor _ in range(3000):\n  os.mkdir("d"); os.chdir("d")',
        planted,
      ],
      { stdio: 'ignore' },
    );
    expect(r.status).toBe(0);
    const restarted = await ProcessSandboxRunner.create({
      baseDir: deepBase,
      uid: DEEP_SANDBOX,
      gid: DEEP_SANDBOX,
      entryPoint: PROBE,
    });
    try {
      expect(await spoolEntries(restarted.spoolRoot)).toEqual([]);
    } finally {
      await restarted.close();
    }
  }, 60_000);

  it('notices a job directory that was replaced while the job ran', async () => {
    const dir = await createJobDir(probe.spoolRoot, randomUUID(), probe.gid);
    const id = await jobDirIdentity(dir);
    expect(await sameJobDir(dir, id)).toBe(true);
    await rename(dir, `${dir}.moved`);
    await symlink(`${dir}.moved`, dir);
    expect(await sameJobDir(dir, id)).toBe(false);
    await rm(dir);
    await rename(`${dir}.moved`, dir);
    expect(await sameJobDir(dir, id)).toBe(true);
    await removeJobDir(dir);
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
    // An input may not take a name the contract uses for its own files.
    for (const name of ['request.json', 'result.json', 'result.json.tmp', 'artifacts', 'input.tmp']) {
      await expect(
        echo.run({
          kind: 'echo',
          jobId: randomUUID(),
          input: { file: refOf(name, text) },
          files: [{ name, body: text }],
          limits: LIMITS,
          signal,
        }),
        name,
      ).rejects.toBeInstanceOf(SandboxRequestError);
    }
    expect(await spoolEntries(echo.spoolRoot)).toEqual([]);
    expect(await readdir(path.join(base, 'echo'))).toEqual(['code', 'root', 'spool']);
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

  it('refuses the files the real runner would refuse: missing, misnamed, other bytes, a reserved name', async () => {
    const fake = new FakeSandboxRunner({ [ref.sha256]: { kind: 'echo', output } });
    await expect(fake.run({ ...task(), files: [] })).rejects.toBeInstanceOf(SandboxRequestError);
    await expect(fake.run({ ...task(), files: [{ name: 'other.txt', body: text }] })).rejects.toBeInstanceOf(
      SandboxRequestError,
    );
    await expect(
      fake.run({ ...task(), files: [{ name: 'input.txt', body: Buffer.from('still encrypted') }] }),
    ).rejects.toBeInstanceOf(SandboxRequestError);
    const reserved = refOf('result.json', text);
    await expect(
      fake.run({ ...task(), input: { file: reserved }, files: [{ name: 'result.json', body: text }] }),
    ).rejects.toBeInstanceOf(SandboxRequestError);
    expect(fake.calls).toEqual([]);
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
