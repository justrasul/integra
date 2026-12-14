import { spawn } from 'node:child_process';
import { constants, existsSync, statSync } from 'node:fs';
import { access, chmod, copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Logger } from 'pino';
import {
  enforceOutputCaps,
  SANDBOX_CONTRACT_VERSION,
  SANDBOX_TASK_KINDS,
  type SandboxFailure,
  type SandboxLimits,
  type SandboxOutput,
  type SandboxResult,
  type SandboxTaskKind,
  type SpoolFileRef,
  sandboxRequestSchema,
  sandboxResultSchema,
} from './contract';
import type { SandboxRunner, SandboxTask } from './port';
import {
  createJobDir,
  prepareSpoolRoot,
  REQUEST_FILE,
  RESULT_FILE,
  readSpoolFile,
  removeJobDir,
  writeSpoolFile,
} from './spool';

// ProcessSandboxRunner (docs/plans/stage-1.md §D.2 "SandboxRunner", §E.3 "Here (no Docker)"): runs the
// Python entry point once per job on this machine, for development, test and demo on generated
// fictional fixtures only (src/platform/adapters.ts refuses `process` in staging and production). The
// real rails, first version (slice 1.1a); the compose runner of slice 1.9 shares the spool rules and the
// contract.
//
// One job:
//   1. the job's spool directory is created (spool.ts: mode 2770, the spool group); the input files and
//      request.json are written there (0660) and checked against the input's references;
//   2. the entry point starts as
//        unshare -n -- prlimit <limits> -- setpriv --reuid U --regid G --clear-groups --no-new-privs
//          --inh-caps=-all --bounding-set=-all -- python3 -I -S main.py <job directory>
//      so it has no network (a new network namespace with only a loopback that is down), runs as an
//      unprivileged user with no supplementary group, no capability and no way to gain one, and has the
//      request's RLIMIT_AS, RLIMIT_CPU, RLIMIT_FSIZE and RLIMIT_NOFILE, plus no core files and a bound
//      on its processes. The environment is a fixed, clean one; stdin is /dev/null;
//   3. a wall-clock timer kills the whole process group (the child leads a new session); when the child
//      exits, the group is killed again, and any process still running as the sandbox user is killed
//      and waited for (a process that left the group with setsid does not outlive its job);
//   4. result.json is read without following links, checked against the contract and the output caps;
//   5. the job directory is removed, whatever happened.
// stdout and stderr are drained and counted, never logged: they may echo the input.
//
// Requirements: root (for `unshare -n` and setpriv) and util-linux's unshare, prlimit and setpriv. When
// the process is not root, the runner refuses unless `allowUnisolated` is set (development only:
// SANDBOX_ALLOW_UNISOLATED, which adapters.ts refuses elsewhere); it then runs under prlimit alone, as
// the current user, with the network. One job at a time per runner, and the sandbox user belongs to
// this runner: two runners must not share a user (step 3 would kill the other's job).
//
// What this runner does not isolate (the container of slice 1.9 does): the file system. The sandbox
// user reads what any user may read and writes where any user may write (for example /tmp); only the
// spool's modes keep it out of the worker's files. Inputs are generated fictional fixtures here.

/** User and group of the sandbox (§E.3: "10001:10001"); the group is the spool group. */
export const SANDBOX_UID = 10001;
export const SANDBOX_GID = 10001;
/** Processes the sandbox user may have at once (RLIMIT_NPROC; a technical default). */
export const SANDBOX_MAX_PROCESSES = 32;
/** How long the runner waits for stdout and stderr to close after the group was killed. */
const CLOSE_GRACE_MS = 2000;
/** How long the runner waits for killed processes of the sandbox user to be gone. */
const STRAY_WAIT_MS = 2000;
/** result.json may be larger than its text: JSON escapes and the fixed fields. */
const RESULT_OVERHEAD_BYTES = 256 * 1024;

const ENTRY_POINT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..',
  'sandbox',
  'tema_sandbox',
  'main.py',
);
const SYSTEM_DIRS = ['/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin'];
/** The only environment the sandbox sees. */
const CLEAN_ENV = Object.freeze({
  PATH: '/usr/local/bin:/usr/bin:/bin',
  LANG: 'C.UTF-8',
  LC_ALL: 'C.UTF-8',
  TZ: 'UTC',
  HOME: '/nonexistent',
});

export class SandboxUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxUnavailableError';
  }
}

/** The caller's task does not match the contract (a bug in the worker, not in the sandbox). */
export class SandboxRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SandboxRequestError';
  }
}

export interface ProcessSandboxRunnerOptions {
  /** Directory of the runner: `code/` (the entry point, read-only) and `spool/` are made inside. */
  baseDir: string;
  /** The sandbox user and group (also the spool group). Default 10001:10001. */
  uid?: number;
  gid?: number;
  /** Python file to run; default sandbox/tema_sandbox/main.py. Tests pass a probe. */
  entryPoint?: string;
  /** Python interpreter; default the first python3 in the system directories. */
  python?: string;
  /** Not root: run without `unshare -n` and setpriv (development only). */
  allowUnisolated?: boolean;
  log?: Pick<Logger, 'info' | 'warn'>;
}

/** What the child process did, without anything it printed. */
export interface ProcessOutcome {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  aborted: boolean;
  stdoutBytes: number;
  stderrBytes: number;
  durationMs: number;
  /** Processes of the sandbox user still alive after the job, killed by the sweep. */
  strays: number;
}

function findBinary(name: string, dirs = SYSTEM_DIRS): string | null {
  for (const d of dirs) {
    const p = path.join(d, name);
    if (existsSync(p)) return p;
  }
  return null;
}

/** Each directory from `dir` up to `/` must let others through (the sandbox user reaches the spool). */
function untraversable(dir: string): string | null {
  let d = path.resolve(dir);
  for (;;) {
    const mode = statSync(d).mode;
    if ((mode & 0o001) === 0) return d;
    const parent = path.dirname(d);
    if (parent === d) return null;
    d = parent;
  }
}

/**
 * PIDs of the live processes whose real user is `uid` (from /proc). A zombie is not counted: it runs
 * nothing and holds nothing, and its parent (init, for a process that left its group) reaps it.
 */
export async function sandboxProcesses(uid: number): Promise<number[]> {
  const pids: number[] = [];
  for (const name of await readdir('/proc')) {
    if (!/^[0-9]+$/.test(name)) continue;
    try {
      const status = await readFile(`/proc/${name}/status`, 'utf8');
      const user = /^Uid:\s+([0-9]+)/m.exec(status);
      const state = /^State:\s+(\S)/m.exec(status);
      if (user && Number(user[1]) === uid && state?.[1] !== 'Z') pids.push(Number(name));
    } catch {
      // The process ended while we looked.
    }
  }
  return pids;
}

/** Kills every live process of `uid` and waits (up to STRAY_WAIT_MS) until none is left; the count killed. */
async function sweep(uid: number): Promise<number> {
  let killed = 0;
  const deadline = performance.now() + STRAY_WAIT_MS;
  for (;;) {
    const pids = await sandboxProcesses(uid);
    if (pids.length === 0) return killed;
    if (performance.now() > deadline) {
      throw new SandboxUnavailableError('processes of the sandbox user survived SIGKILL');
    }
    for (const pid of pids) {
      try {
        process.kill(pid, 'SIGKILL');
        killed += 1;
      } catch {
        // Gone already.
      }
    }
    await new Promise((r) => setTimeout(r, 20));
  }
}

function killGroup(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // ESRCH: the group is gone.
  }
}

/** The input's file references (the tasks that take a file). */
function fileRefsOf(input: unknown): SpoolFileRef[] {
  const file = (input as { file?: SpoolFileRef } | null)?.file;
  return file ? [file] : [];
}

/** Signals that mean a limit ended the process: CPU, file size, or a kill the runner did not send. */
const LIMIT_SIGNALS = new Set<NodeJS.Signals>(['SIGXCPU', 'SIGXFSZ', 'SIGKILL', 'SIGSEGV', 'SIGBUS']);

export class ProcessSandboxRunner implements SandboxRunner {
  readonly isolated: boolean;
  readonly uid: number;
  readonly gid: number;
  readonly spoolRoot: string;
  readonly #entry: string;
  readonly #python: string;
  readonly #bins: { unshare: string; prlimit: string; setpriv: string | null };
  readonly #log: ProcessSandboxRunnerOptions['log'];
  #tail: Promise<unknown> = Promise.resolve();

  private constructor(o: {
    isolated: boolean;
    uid: number;
    gid: number;
    spoolRoot: string;
    entry: string;
    python: string;
    bins: { unshare: string; prlimit: string; setpriv: string | null };
    log: ProcessSandboxRunnerOptions['log'];
  }) {
    this.isolated = o.isolated;
    this.uid = o.uid;
    this.gid = o.gid;
    this.spoolRoot = o.spoolRoot;
    this.#entry = o.entry;
    this.#python = o.python;
    this.#bins = o.bins;
    this.#log = o.log;
  }

  /**
   * Checks the machine, copies the entry point into `<baseDir>/code/` (read-only for everyone, owned by
   * this process) and prepares `<baseDir>/spool/`, removing what an earlier run left there.
   */
  static async create(opts: ProcessSandboxRunnerOptions): Promise<ProcessSandboxRunner> {
    const root = process.getuid?.() === 0;
    if (!root && !opts.allowUnisolated) {
      throw new SandboxUnavailableError(
        'the process sandbox needs root for `unshare -n` and setpriv; in development only, SANDBOX_ALLOW_UNISOLATED=1 runs it without them',
      );
    }
    const isolated = root;
    const uid = isolated ? (opts.uid ?? SANDBOX_UID) : (process.getuid?.() ?? 0);
    const gid = isolated ? (opts.gid ?? SANDBOX_GID) : (process.getgid?.() ?? 0);
    if (isolated && (uid === 0 || gid === 0))
      throw new SandboxUnavailableError('the sandbox user is not root');
    const prlimit = findBinary('prlimit');
    const unshare = findBinary('unshare');
    const setpriv = findBinary('setpriv');
    if (!prlimit || (isolated && (!unshare || !setpriv))) {
      throw new SandboxUnavailableError('util-linux unshare, prlimit and setpriv are needed');
    }
    const python = opts.python ?? findBinary('python3');
    if (!python) throw new SandboxUnavailableError('no python3 in the system directories');
    const source = opts.entryPoint ?? ENTRY_POINT;
    await access(source, constants.R_OK);

    const base = path.resolve(opts.baseDir);
    await mkdir(base, { recursive: true });
    await chmod(base, 0o711);
    if (isolated) {
      const blocked = untraversable(base);
      if (blocked) {
        throw new SandboxUnavailableError(
          `the sandbox user cannot reach the spool: ${blocked} does not let others through (mode o+x)`,
        );
      }
    }
    const codeDir = path.join(base, 'code');
    await mkdir(codeDir, { recursive: true });
    await chmod(codeDir, 0o755);
    const entry = path.join(codeDir, 'main.py');
    await chmod(entry, 0o644).catch(() => undefined);
    await copyFile(source, entry);
    await chmod(entry, 0o444);
    const spoolRoot = path.join(base, 'spool');
    await prepareSpoolRoot(spoolRoot, gid);
    return new ProcessSandboxRunner({
      isolated,
      uid,
      gid,
      spoolRoot,
      entry,
      python,
      bins: { unshare: unshare ?? '', prlimit, setpriv },
      log: opts.log,
    });
  }

  run<K extends SandboxTaskKind>(task: SandboxTask<K>): Promise<SandboxResult<K>> {
    if (!(SANDBOX_TASK_KINDS as readonly string[]).includes(task.kind)) {
      return Promise.reject(new SandboxRequestError('unknown sandbox task kind'));
    }
    const parsed = sandboxRequestSchema(task.kind).safeParse({
      v: SANDBOX_CONTRACT_VERSION,
      jobId: task.jobId,
      kind: task.kind,
      input: task.input,
      limits: task.limits,
    });
    if (!parsed.success) {
      const where = parsed.error.issues.map((i) => i.path.join('.') || 'request').join(', ');
      return Promise.reject(new SandboxRequestError(`sandbox request refused at: ${where}`));
    }
    // One job at a time: the sandbox user belongs to this runner (see the stray sweep).
    const next = this.#tail.then(() => this.#runOne(task, parsed.data));
    this.#tail = next.catch(() => undefined);
    return next;
  }

  async #runOne<K extends SandboxTaskKind>(task: SandboxTask<K>, request: object): Promise<SandboxResult<K>> {
    const dir = await createJobDir(this.spoolRoot, task.jobId, this.gid);
    try {
      const refs = fileRefsOf(task.input);
      if (task.files.length !== refs.length) {
        throw new SandboxRequestError('the files given are not the files the input refers to');
      }
      for (const ref of refs) {
        const file = task.files.find((f) => f.name === ref.name);
        if (!file) throw new SandboxRequestError('a file the input refers to was not given');
        const written = await writeSpoolFile(dir, file.name, file.body, this.gid);
        if (written.sizeBytes !== ref.sizeBytes || written.sha256 !== ref.sha256) {
          throw new SandboxRequestError('an input file differs from its reference (size or SHA-256)');
        }
      }
      await writeSpoolFile(dir, REQUEST_FILE, JSON.stringify(request), this.gid);

      const outcome = await this.spawnEntry(dir, task.limits, task.signal);
      if (outcome.aborted) {
        throw task.signal.reason instanceof Error ? task.signal.reason : new Error('sandbox job aborted');
      }
      const result = await this.#readResult(task, dir, outcome);
      this.#log?.info(
        {
          sandbox: 'process',
          kind: task.kind,
          jobId: task.jobId,
          status: result.status,
          ...(result.status === 'failed' ? { reason: result.reason } : {}),
          exitCode: outcome.exitCode,
          signal: outcome.signal,
          durationMs: outcome.durationMs,
          stdoutBytes: outcome.stdoutBytes,
          stderrBytes: outcome.stderrBytes,
        },
        'sandbox job finished',
      );
      return result;
    } finally {
      await removeJobDir(dir);
    }
  }

  async #readResult<K extends SandboxTaskKind>(
    task: SandboxTask<K>,
    dir: string,
    outcome: ProcessOutcome,
  ): Promise<SandboxResult<K>> {
    const failed = (reason: SandboxFailure): SandboxResult<K> => ({
      status: 'failed',
      kind: task.kind,
      reason,
    });
    if (outcome.timedOut) return failed('timeout');
    const cap = task.limits.maxOutputBytes * 6 + RESULT_OVERHEAD_BYTES;
    let read: Awaited<ReturnType<typeof readSpoolFile>>;
    try {
      read = await readSpoolFile(dir, RESULT_FILE, cap);
    } catch {
      return failed('contract_violation');
    }
    if (read.kind === 'too_large') return failed('output_cap');
    if (read.kind === 'missing') {
      if (outcome.signal && LIMIT_SIGNALS.has(outcome.signal)) return failed('resource_limit');
      if (outcome.exitCode === 64 || outcome.exitCode === 65) return failed('contract_violation');
      return failed('internal_error');
    }
    let json: unknown;
    try {
      json = JSON.parse(read.bytes.toString('utf8'));
    } catch {
      return failed('contract_violation');
    }
    const parsed = sandboxResultSchema(task.kind).safeParse(json);
    if (!parsed.success) return failed('contract_violation');
    // The schema is generic over K, so TypeScript cannot narrow its output; this is its shape.
    const data = parsed.data as
      | { jobId: string; status: 'ok'; output: SandboxOutput<K> }
      | { jobId: string; status: 'failed'; reason: SandboxFailure };
    if (data.jobId !== task.jobId) return failed('contract_violation');
    const result: SandboxResult<K> =
      data.status === 'ok' ? { status: 'ok', kind: task.kind, output: data.output } : failed(data.reason);
    return enforceOutputCaps(result, task.limits);
  }

  /** The command line of one job (exported for tests and the research record). */
  commandFor(dir: string, limits: SandboxLimits): { file: string; args: string[] } {
    const limitArgs = [
      `--as=${limits.memoryBytes}`,
      `--cpu=${limits.cpuSeconds}:${limits.cpuSeconds + 1}`,
      `--fsize=${limits.maxFileBytes}`,
      `--nofile=${limits.maxOpenFiles}`,
      '--core=0',
      ...(this.isolated ? [`--nproc=${SANDBOX_MAX_PROCESSES}`] : []),
    ];
    const python = [this.#python, '-I', '-S', this.#entry, dir];
    if (!this.isolated) return { file: this.#bins.prlimit, args: [...limitArgs, '--', ...python] };
    return {
      file: this.#bins.unshare,
      args: [
        '-n',
        '--',
        this.#bins.prlimit,
        ...limitArgs,
        '--',
        this.#bins.setpriv ?? 'setpriv',
        `--reuid=${this.uid}`,
        `--regid=${this.gid}`,
        '--clear-groups',
        '--no-new-privs',
        '--inh-caps=-all',
        '--bounding-set=-all',
        '--',
        ...python,
      ],
    };
  }

  /**
   * Starts the entry point on a job directory and waits for it, under the limits and the wall clock.
   * Public for the sandbox's own tests; pipeline code calls run().
   */
  spawnEntry(dir: string, limits: SandboxLimits, signal: AbortSignal): Promise<ProcessOutcome> {
    const { file, args } = this.commandFor(dir, limits);
    const started = performance.now();
    return new Promise<ProcessOutcome>((resolve, reject) => {
      let timedOut = false;
      let aborted = false;
      let stdoutBytes = 0;
      let stderrBytes = 0;
      const child = spawn(file, args, {
        cwd: dir,
        // Next.js types declare NODE_ENV on every ProcessEnv; the sandbox gets none.
        env: { ...CLEAN_ENV } as unknown as NodeJS.ProcessEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: true,
      });
      child.stdout.on('data', (b: Buffer) => {
        stdoutBytes += b.length;
      });
      child.stderr.on('data', (b: Buffer) => {
        stderrBytes += b.length;
      });
      const timer = setTimeout(() => {
        timedOut = true;
        killGroup(child.pid);
      }, limits.wallClockMs);
      const onAbort = () => {
        aborted = true;
        killGroup(child.pid);
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
      let exit: { code: number | null; signal: NodeJS.Signals | null } | null = null;
      let finished = false;
      const finish = async () => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        // Whatever the child left in its group, and whatever left the group, ends with the job.
        killGroup(child.pid);
        let strays = 0;
        if (this.isolated) {
          try {
            strays = await sweep(this.uid);
          } catch (error) {
            reject(error);
            return;
          }
          if (strays > 0)
            this.#log?.warn({ sandbox: 'process', strays }, 'sandbox processes outlived their job');
        }
        resolve({
          exitCode: exit?.code ?? null,
          signal: exit?.signal ?? null,
          timedOut,
          aborted,
          stdoutBytes,
          stderrBytes,
          durationMs: Math.round(performance.now() - started),
          strays,
        });
      };
      child.on('error', (error) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', onAbort);
        reject(new SandboxUnavailableError(`the sandbox process could not start: ${error.message}`));
      });
      child.on('exit', (code, sig) => {
        exit = { code, signal: sig };
        killGroup(child.pid);
        // stdout and stderr close once every holder is gone; the kill above makes that prompt.
        const grace = setTimeout(() => void finish(), CLOSE_GRACE_MS);
        child.on('close', () => {
          clearTimeout(grace);
          void finish();
        });
      });
    });
  }
}
