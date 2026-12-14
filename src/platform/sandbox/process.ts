import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { access, chmod, chown, copyFile, mkdir, readdir, readFile } from 'node:fs/promises';
import net from 'node:net';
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
  sandboxRequestSchema,
  sandboxResultSchema,
} from './contract';
import { SandboxRequestError, SandboxUnavailableError } from './errors';
import { assertMatchesRef, pairTaskFiles } from './files';
import type { SandboxRunner, SandboxTask } from './port';
import {
  clearSpoolRoot,
  createJobDir,
  jobDirIdentity,
  prepareSpoolRoot,
  REQUEST_FILE,
  RESULT_FILE,
  readSpoolFile,
  removeJobDir,
  SpoolError,
  sameJobDir,
  writeSpoolFile,
} from './spool';

export { SandboxRequestError, SandboxUnavailableError } from './errors';

// ProcessSandboxRunner (docs/plans/stage-1.md §D.2 "SandboxRunner", §E.3 "Here (no Docker)"): runs the
// Python entry point once per job on this machine, for development and test on generated fictional
// fixtures only (src/platform/adapters.ts refuses `process` in demo, staging and production). The real
// rails, first version (slice 1.1a, hardened after its review); the compose runner of slice 1.9 shares
// the spool rules and the contract.
//
// One job:
//   1. the input files are paired with the input's references (./files.ts); the job's spool directory
//      is created (spool.ts: mode 2770, the spool group); the files and request.json are written there
//      (0660) and checked against the references (size and SHA-256);
//   2. the entry point starts as
//        setpriv --pdeathsig=KILL -- unshare -n -m -i -u -- /bin/sh -c <ROOT_SCRIPT> ...
//          chroot <root> prlimit <limits> -- setpriv --reuid U --regid G --clear-groups --no-new-privs
//            --inh-caps=-all --bounding-set=-all --pdeathsig=KILL -- python3 -I -S /code/main.py /job
//      ROOT_SCRIPT, still root but in the new mount namespace, builds the job's own root on a tmpfs: /usr
//      and the library directories read-only, /etc holding only ld.so.cache, a /dev with null, zero,
//      full, random and urandom, a fresh /tmp and /dev/shm (tmpfs, at most maxFileBytes each, gone with
//      the job), a /proc of its own that shows only the sandbox's own processes (hidepid=invisible), the
//      entry point read-only at /code and the job directory at /job; the root is then made read-only.
//      So the sandbox:
//        - has no network: no interface but a loopback that is down (IP), no Unix socket of the host
//          (its file system is not visible; abstract sockets belong to the network namespace), its own
//          System V IPC and host name;
//        - sees no file of the host but the system's programs and libraries: not the repository, not
//          .env.local, not the spool root or another job;
//        - runs as an unprivileged user with no supplementary group, no capability and no way to gain
//          one; a chrooted process may not create a user namespace (unshare(2), EPERM), so it cannot
//          regain capabilities there either (review of slice 1.1a);
//        - has the request's RLIMIT_AS, RLIMIT_CPU, RLIMIT_FSIZE and RLIMIT_NOFILE, no core files and a
//          bound on its processes; a fixed, clean environment; stdin /dev/null;
//        - is killed when the worker dies (PR_SET_PDEATHSIG, set again after the user change, which
//          clears it);
//   3. a wall-clock timer kills the whole process group (the child leads a new session); when the child
//      exits, the group is killed again, and any process still running as the sandbox user is killed as
//      that user (`kill -9 -1`, never a PID root picked, which could have been reused) and waited for;
//   4. the job directory must still be the one the worker created (device and inode); result.json is
//      read without following links, checked against the contract and the output caps;
//   5. the job directory and anything else in the spool root are removed, whatever happened; a failure
//      to remove is logged and does not replace the job's result.
// stdout and stderr are drained and counted, never logged: they may echo the input.
//
// One runner per sandbox user: create() takes a lock on the user for the runner's lifetime (an abstract
// Unix socket, released when the process dies), refuses a user or group that has an account on this
// machine (the sweep kills every process of the user), kills what an earlier runner of the user left,
// empties the spool, and runs a self-check through the same chain: the right user, no Unix socket of
// the host reachable, no IP route, no user namespace, no host path visible. Any failure is a
// SandboxUnavailableError. One job at a time per runner.
//
// Requirements: root (namespaces, mounts, setpriv), util-linux's unshare, prlimit, setpriv and mount,
// coreutils' chroot, and a python3 below /usr. When the process is not root, the runner refuses unless
// `allowUnisolated` is set (development only: SANDBOX_ALLOW_UNISOLATED, which adapters.ts refuses
// elsewhere); it then runs under prlimit alone, as the current user, with the network and the host's
// file system.
//
// What it does not do (the container of slice 1.9 does, or a dated note in the plan says who): no
// seccomp filter (an AF_VSOCK socket can still be created; nothing listens to it here), no cgroup (the
// tmpfs pages and the job directory's file count are bounded by the tmpfs size and nothing else), and
// the system's programs and libraries stay readable.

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
/** Inodes per tmpfs of a job (/tmp, /dev/shm): a technical bound on what a job can create there. */
const TMPFS_INODES = 4096;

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
  TMPDIR: '/tmp',
});

/**
 * Builds the job's root and enters it (run by /bin/sh as root, inside the new mount namespace; the
 * mounts vanish with the namespace when the job ends). Arguments: root, code directory, job
 * directory, tmpfs size in bytes, chroot, then the command to run inside. No value from a task reaches
 * this script: the paths are the runner's and the sizes are numbers.
 */
const ROOT_SCRIPT = `set -eu
PATH=/usr/sbin:/usr/bin:/sbin:/bin
root=$1; code=$2; job=$3; tmpsize=$4; chroot=$5; shift 5
mount -t tmpfs -o mode=0755,size=1m,nr_inodes=256,nosuid,nodev tmpfs "$root"
for d in usr bin sbin lib lib32 lib64 libx32; do
  if [ -L "/$d" ]; then ln -s "$(readlink "/$d")" "$root/$d"
  elif [ -d "/$d" ]; then
    mkdir "$root/$d"; mount --bind "/$d" "$root/$d"; mount -o remount,bind,ro,nosuid,nodev "$root/$d"
  fi
done
mkdir "$root/etc" "$root/dev" "$root/proc" "$root/tmp" "$root/code" "$root/job"
if [ -f /etc/ld.so.cache ]; then
  : > "$root/etc/ld.so.cache"
  mount --bind /etc/ld.so.cache "$root/etc/ld.so.cache"; mount -o remount,bind,ro "$root/etc/ld.so.cache"
fi
mount -t tmpfs -o mode=0755,size=64k,nr_inodes=64,nosuid,noexec tmpfs "$root/dev"
for n in null zero full random urandom; do : > "$root/dev/$n"; mount --bind "/dev/$n" "$root/dev/$n"; done
mkdir "$root/dev/shm"
for t in "$root/dev/shm" "$root/tmp"; do
  mount -t tmpfs -o "mode=1777,size=$tmpsize,nr_inodes=${TMPFS_INODES},nosuid,nodev,noexec" tmpfs "$t"
done
mount -t proc -o nosuid,nodev,noexec,hidepid=invisible,subset=pid proc "$root/proc"
mount --bind "$code" "$root/code"; mount -o remount,bind,ro,nosuid,nodev "$root/code"
mount --bind "$job" "$root/job"; mount -o remount,bind,nosuid,nodev,noexec "$root/job"
mount -o remount,bind,ro "$root"
PATH=${CLEAN_ENV.PATH}
unset PWD OLDPWD
exec "$chroot" "$root" "$@"
`;

/**
 * The start-up self-check, run inside the sandbox through the same chain. Writes what it found to
 * /job/selfcheck.json. argv[1]: a host path that must not be visible; /job/sockets.txt: the host's
 * Unix socket paths (abstract ones start with @), none of which may be reachable.
 */
const SELF_CHECK = `import ctypes, errno, json, os, socket, sys
def code(n):
    return errno.errorcode.get(n, str(n))
reached = 0
with open("/job/sockets.txt", encoding="utf-8") as f:
    paths = [line.rstrip("\\n") for line in f if line.strip()]
for p in paths:
    a = "\\0" + p[1:] if p.startswith("@") else p
    for t in (socket.SOCK_STREAM, socket.SOCK_DGRAM, socket.SOCK_SEQPACKET):
        s = socket.socket(socket.AF_UNIX, t)
        try:
            s.settimeout(0.5)
            s.connect(a)
            reached += 1
            break
        except OSError:
            pass
        finally:
            s.close()
s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
try:
    s.settimeout(1)
    s.connect(("192.0.2.1", 9))
    inet = "connected"
except OSError as e:
    inet = code(e.errno) if e.errno else type(e).__name__
finally:
    s.close()
libc = ctypes.CDLL(None, use_errno=True)
userns = "created" if libc.unshare(0x10000000) == 0 else code(ctypes.get_errno())
result = {
    "uid": os.getuid(), "gid": os.getgid(), "groups": os.getgroups(),
    "sockets": len(paths), "unixReached": reached, "inet": inet, "userns": userns,
    "hostPathVisible": os.path.exists(sys.argv[1]),
}
with open("/job/selfcheck.json", "w", encoding="utf-8") as f:
    json.dump(result, f)
`;

const SELF_CHECK_LIMITS: SandboxLimits = {
  wallClockMs: 15_000,
  cpuSeconds: 10,
  memoryBytes: 512 * 1024 * 1024,
  maxFileBytes: 1024 * 1024,
  maxOpenFiles: 64,
  maxOutputBytes: 64 * 1024,
  maxSegments: 1,
  maxSegmentChars: 1,
};
/** Most host socket paths the self-check tries (/proc/net/unix can be long on a busy machine). */
const SELF_CHECK_MAX_SOCKETS = 2048;

export interface ProcessSandboxRunnerOptions {
  /** Directory of the runner: `code/` (the entry point), `root/` (mount point) and `spool/` inside. */
  baseDir: string;
  /** The sandbox user and group (also the spool group); no account may use them. Default 10001:10001. */
  uid?: number;
  gid?: number;
  /** Python file to run; default sandbox/tema_sandbox/main.py. Tests pass a probe. */
  entryPoint?: string;
  /** Python interpreter; default the first python3 in the system directories. Must be below /usr. */
  python?: string;
  /** Not root: run under prlimit alone, without namespaces, root or user change (development only). */
  allowUnisolated?: boolean;
  log?: Pick<Logger, 'info' | 'warn' | 'error'>;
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

interface Bins {
  prlimit: string;
  unshare: string;
  setpriv: string;
  chroot: string;
  sh: string;
}

function findBinary(name: string, dirs = SYSTEM_DIRS): string | null {
  for (const d of dirs) {
    const p = path.join(d, name);
    if (existsSync(p)) return p;
  }
  return null;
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

/** Runs a command and resolves with its exit code; stdio is ignored. */
function runQuiet(file: string, args: string[]): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      stdio: 'ignore',
      env: { PATH: '/usr/bin:/bin' } as unknown as NodeJS.ProcessEnv,
    });
    child.on('error', reject);
    child.on('exit', (code) => resolve(code));
  });
}

/**
 * Kills every live process of the sandbox user as that user (`kill -9 -1` signals exactly the
 * processes the user may signal, and a reused PID of another user is not among them) and waits until
 * none is left. Returns how many there were.
 */
async function sweep(uid: number, gid: number, bins: Bins): Promise<number> {
  const found = (await sandboxProcesses(uid)).length;
  if (found === 0) return 0;
  const deadline = performance.now() + STRAY_WAIT_MS;
  for (;;) {
    // kill -1 never signals the caller itself; sh's exit status is not meaningful here (nothing may be
    // left to signal), the /proc check below is. `kill -9 -1`, not `kill -s KILL -1`: dash reads the
    // latter's -1 as an option.
    await runQuiet(bins.setpriv, [
      `--reuid=${uid}`,
      `--regid=${gid}`,
      '--clear-groups',
      '--no-new-privs',
      '--inh-caps=-all',
      '--bounding-set=-all',
      '--',
      bins.sh,
      '-c',
      'kill -9 -1 2>/dev/null; exit 0',
    ]);
    if ((await sandboxProcesses(uid)).length === 0) return found;
    if (performance.now() > deadline) {
      throw new SandboxUnavailableError('processes of the sandbox user survived SIGKILL');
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

/** True if a line of /etc/passwd (field 3) or /etc/group (field 3) uses `id`. */
async function accountUses(file: string, id: number): Promise<boolean> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch {
    return false;
  }
  return text.split('\n').some((line) => line.split(':')[2] === String(id));
}

/**
 * The lock on a sandbox user: an abstract Unix socket named after the user, in this machine's network
 * namespace. A second listener gets EADDRINUSE; the kernel releases it when the process dies, so a
 * crashed worker leaves no stale lock.
 */
function lockSandboxUser(uid: number): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((c) => c.destroy());
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(
        error.code === 'EADDRINUSE'
          ? new SandboxUnavailableError(`sandbox user ${uid} belongs to another runner on this machine`)
          : new SandboxUnavailableError(`the lock on sandbox user ${uid} failed: ${error.message}`),
      );
    });
    server.listen(`\0tema-sandbox-uid-${uid}`, () => {
      server.unref();
      resolve(server);
    });
  });
}

/** The host's Unix socket paths, from /proc/net/unix (column 8; abstract ones start with @). */
async function hostSocketPaths(): Promise<string[]> {
  const text = await readFile('/proc/net/unix', 'utf8');
  const paths = text
    .split('\n')
    .slice(1)
    .map((l) => l.trim().split(/\s+/)[7])
    .filter((p): p is string => Boolean(p) && !p?.includes('\n'));
  return [...new Set(paths)].slice(0, SELF_CHECK_MAX_SOCKETS);
}

/** Signals that mean a limit ended the process: CPU, file size, or a kill the runner did not send. */
const LIMIT_SIGNALS = new Set<NodeJS.Signals>(['SIGXCPU', 'SIGXFSZ', 'SIGKILL', 'SIGSEGV', 'SIGBUS']);

/** Wraps an unexpected spool or file-system error; a request error passes through. */
function unavailable(error: unknown, what: string): Error {
  if (error instanceof SandboxRequestError || error instanceof SandboxUnavailableError) return error;
  return new SandboxUnavailableError(`the sandbox spool failed while ${what}`, { cause: error });
}

export class ProcessSandboxRunner implements SandboxRunner {
  readonly isolated: boolean;
  readonly uid: number;
  readonly gid: number;
  readonly spoolRoot: string;
  readonly #rootDir: string;
  readonly #codeDir: string;
  readonly #entry: string;
  readonly #python: string;
  readonly #bins: Bins;
  readonly #log: ProcessSandboxRunnerOptions['log'];
  readonly #lock: net.Server | null;
  #closed = false;
  #tail: Promise<unknown> = Promise.resolve();

  private constructor(o: {
    isolated: boolean;
    uid: number;
    gid: number;
    spoolRoot: string;
    rootDir: string;
    codeDir: string;
    entry: string;
    python: string;
    bins: Bins;
    log: ProcessSandboxRunnerOptions['log'];
    lock: net.Server | null;
  }) {
    this.isolated = o.isolated;
    this.uid = o.uid;
    this.gid = o.gid;
    this.spoolRoot = o.spoolRoot;
    this.#rootDir = o.rootDir;
    this.#codeDir = o.codeDir;
    this.#entry = o.entry;
    this.#python = o.python;
    this.#bins = o.bins;
    this.#log = o.log;
    this.#lock = o.lock;
  }

  /**
   * Checks the machine, locks the sandbox user, kills what an earlier runner of the user left, copies
   * the entry point into `<baseDir>/code/` (read-only), prepares `<baseDir>/spool/` (empty) and runs the
   * isolation self-check. Call close() when done.
   */
  static async create(opts: ProcessSandboxRunnerOptions): Promise<ProcessSandboxRunner> {
    const root = process.getuid?.() === 0;
    if (!root && !opts.allowUnisolated) {
      throw new SandboxUnavailableError(
        'the process sandbox needs root for its namespaces, mounts and setpriv; in development only, SANDBOX_ALLOW_UNISOLATED=1 runs it without them',
      );
    }
    const isolated = root;
    const uid = isolated ? (opts.uid ?? SANDBOX_UID) : (process.getuid?.() ?? 0);
    const gid = isolated ? (opts.gid ?? SANDBOX_GID) : (process.getgid?.() ?? 0);
    if (isolated && (uid === 0 || gid === 0))
      throw new SandboxUnavailableError('the sandbox user is not root');
    if (isolated && ((await accountUses('/etc/passwd', uid)) || (await accountUses('/etc/group', gid)))) {
      throw new SandboxUnavailableError(
        `sandbox user ${uid} or group ${gid} has an account on this machine; the runner kills every process of its user, so it takes only unused IDs`,
      );
    }
    const bins = {
      prlimit: findBinary('prlimit'),
      unshare: findBinary('unshare'),
      setpriv: findBinary('setpriv'),
      chroot: findBinary('chroot'),
      sh: findBinary('sh', ['/bin', '/usr/bin']),
    };
    if (!bins.prlimit || (isolated && (!bins.unshare || !bins.setpriv || !bins.chroot || !bins.sh))) {
      throw new SandboxUnavailableError(
        'util-linux unshare, prlimit and setpriv, chroot and /bin/sh are needed',
      );
    }
    const python = opts.python ?? findBinary('python3');
    if (!python) throw new SandboxUnavailableError('no python3 in the system directories');
    if (isolated && !python.startsWith('/usr/')) {
      throw new SandboxUnavailableError(
        'the sandbox sees only /usr and the library directories: python3 must be below /usr',
      );
    }
    const source = opts.entryPoint ?? ENTRY_POINT;
    await access(source, constants.R_OK);

    const lock = isolated ? await lockSandboxUser(uid) : null;
    try {
      const full = bins as Bins;
      if (isolated) await sweep(uid, gid, full);
      const base = path.resolve(opts.baseDir);
      await mkdir(base, { recursive: true });
      // The worker and the spool group pass through; others see nothing. The sandbox itself reaches its
      // job directory through a bind mount, not through these paths.
      if (isolated) await chown(base, 0, gid);
      await chmod(base, 0o710);
      const rootDir = path.join(base, 'root');
      await mkdir(rootDir, { recursive: true });
      await chmod(rootDir, 0o700);
      const codeDir = path.join(base, 'code');
      await mkdir(codeDir, { recursive: true });
      await chmod(codeDir, 0o755);
      const entry = path.join(codeDir, 'main.py');
      await chmod(entry, 0o644).catch(() => undefined);
      await copyFile(source, entry);
      await chmod(entry, 0o444);
      const spoolRoot = path.join(base, 'spool');
      await prepareSpoolRoot(spoolRoot, gid);
      const runner = new ProcessSandboxRunner({
        isolated,
        uid,
        gid,
        spoolRoot,
        rootDir,
        codeDir,
        entry,
        python,
        bins: full,
        log: opts.log,
        lock,
      });
      if (isolated) await runner.#selfCheck();
      return runner;
    } catch (error) {
      lock?.close();
      throw error instanceof SandboxUnavailableError
        ? error
        : new SandboxUnavailableError('the process sandbox could not be prepared', { cause: error });
    }
  }

  /** Releases the sandbox user. Jobs already queued still run; new ones are refused. */
  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    await this.#tail.catch(() => undefined);
    await new Promise<void>((resolve) => {
      if (!this.#lock) resolve();
      else this.#lock.close(() => resolve());
    });
  }

  run<K extends SandboxTaskKind>(task: SandboxTask<K>): Promise<SandboxResult<K>> {
    if (this.#closed) return Promise.reject(new SandboxUnavailableError('the sandbox runner is closed'));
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
    let pairs: ReturnType<typeof pairTaskFiles>;
    try {
      pairs = pairTaskFiles(task.input, task.files);
    } catch (error) {
      return Promise.reject(error);
    }
    // One job at a time: the sandbox user belongs to this runner (see the sweep).
    const next = this.#tail.then(() => this.#runOne(task, parsed.data, pairs));
    this.#tail = next.catch(() => undefined);
    return next;
  }

  async #runOne<K extends SandboxTaskKind>(
    task: SandboxTask<K>,
    request: object,
    pairs: ReturnType<typeof pairTaskFiles>,
  ): Promise<SandboxResult<K>> {
    let dir: string;
    try {
      dir = await createJobDir(this.spoolRoot, task.jobId, this.gid);
    } catch (error) {
      throw unavailable(error, 'creating the job directory');
    }
    try {
      const identity = await jobDirIdentity(dir).catch((error) => {
        throw unavailable(error, 'reading the job directory');
      });
      for (const { ref, file } of pairs) {
        const written = await writeSpoolFile(dir, file.name, file.body, this.gid).catch((error) => {
          throw unavailable(error, 'writing an input file');
        });
        assertMatchesRef(ref, written);
      }
      await writeSpoolFile(dir, REQUEST_FILE, JSON.stringify(request), this.gid).catch((error) => {
        throw unavailable(error, 'writing the request');
      });

      const outcome = await this.spawnEntry(dir, task.limits, task.signal);
      if (outcome.aborted) {
        throw task.signal.reason instanceof Error ? task.signal.reason : new Error('sandbox job aborted');
      }
      const result = (await sameJobDir(dir, identity))
        ? await this.#readResult(task, dir, outcome)
        : ({ status: 'failed', kind: task.kind, reason: 'contract_violation' } satisfies SandboxResult<K>);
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
      await this.#cleanUp(dir, task.jobId);
    }
  }

  /** Removes the job directory and anything else in the spool root; logs, never throws. */
  async #cleanUp(dir: string, jobId: string): Promise<void> {
    try {
      await removeJobDir(dir);
    } catch (error) {
      this.#log?.error(
        { sandbox: 'process', jobId, error: error instanceof SpoolError ? error.message : String(error) },
        'sandbox job directory could not be removed',
      );
    }
    try {
      const extra = await clearSpoolRoot(this.spoolRoot);
      if (extra.length > 0) {
        this.#log?.warn(
          { sandbox: 'process', jobId, entries: extra.length },
          'unexpected entries in the spool root',
        );
      }
    } catch (error) {
      this.#log?.error(
        { sandbox: 'process', jobId, error: error instanceof SpoolError ? error.message : String(error) },
        'the spool root could not be cleared',
      );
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

  /** The self-check of create(): see the header. */
  async #selfCheck(): Promise<void> {
    const dir = await createJobDir(this.spoolRoot, randomUUID(), this.gid);
    try {
      await writeSpoolFile(dir, 'sockets.txt', `${(await hostSocketPaths()).join('\n')}\n`, this.gid);
      const outcome = await this.#spawn(
        dir,
        SELF_CHECK_LIMITS,
        new AbortController().signal,
        [this.#python, '-I', '-S', '-c', SELF_CHECK, this.spoolRoot],
        true,
      );
      const read = await readSpoolFile(dir, 'selfcheck.json', 64 * 1024).catch(() => ({
        kind: 'missing' as const,
      }));
      if (read.kind !== 'ok') {
        throw new SandboxUnavailableError(
          `the sandbox self-check did not run (exit ${outcome.exitCode ?? outcome.signal}): ${outcome.stderr.slice(-2000)}`,
        );
      }
      const found = JSON.parse(read.bytes.toString('utf8')) as Record<string, unknown>;
      const expected = {
        uid: this.uid,
        gid: this.gid,
        groups: [] as number[],
        unixReached: 0,
        inet: 'ENETUNREACH',
        userns: 'EPERM',
        hostPathVisible: false,
      };
      const wrong = Object.entries(expected).filter(
        ([k, v]) => JSON.stringify(found[k]) !== JSON.stringify(v),
      );
      if (wrong.length > 0) {
        throw new SandboxUnavailableError(
          `the sandbox self-check failed: ${wrong.map(([k]) => `${k}=${JSON.stringify(found[k])}`).join(', ')}`,
        );
      }
      this.#log?.info(
        { sandbox: 'process', uid: this.uid, sockets: found.sockets, durationMs: outcome.durationMs },
        'sandbox self-check passed',
      );
    } finally {
      await removeJobDir(dir);
    }
  }

  /** The command line of one job, running `inner` inside the sandbox (exported for tests and records). */
  commandFor(dir: string, limits: SandboxLimits, inner?: string[]): { file: string; args: string[] } {
    const limitArgs = [
      `--as=${limits.memoryBytes}`,
      `--cpu=${limits.cpuSeconds}:${limits.cpuSeconds + 1}`,
      `--fsize=${limits.maxFileBytes}`,
      `--nofile=${limits.maxOpenFiles}`,
      '--core=0',
      ...(this.isolated ? [`--nproc=${SANDBOX_MAX_PROCESSES}`] : []),
    ];
    if (!this.isolated) {
      return {
        file: this.#bins.prlimit,
        args: [...limitArgs, '--', ...(inner ?? [this.#python, '-I', '-S', this.#entry, dir])],
      };
    }
    const b = this.#bins;
    return {
      file: b.setpriv,
      args: [
        '--pdeathsig=KILL',
        '--',
        b.unshare,
        '--net',
        '--mount',
        '--ipc',
        '--uts',
        '--propagation',
        'private',
        '--',
        b.sh,
        '-c',
        ROOT_SCRIPT,
        'tema-sandbox-root',
        this.#rootDir,
        this.#codeDir,
        dir,
        String(limits.maxFileBytes),
        b.chroot,
        b.prlimit,
        ...limitArgs,
        '--',
        b.setpriv,
        `--reuid=${this.uid}`,
        `--regid=${this.gid}`,
        '--clear-groups',
        '--no-new-privs',
        '--inh-caps=-all',
        '--bounding-set=-all',
        '--pdeathsig=KILL',
        '--',
        ...(inner ?? [this.#python, '-I', '-S', `/code/${path.basename(this.#entry)}`, '/job']),
      ],
    };
  }

  /**
   * Starts the entry point on a job directory and waits for it, under the limits and the wall clock.
   * Public for the sandbox's own tests; pipeline code calls run().
   */
  async spawnEntry(dir: string, limits: SandboxLimits, signal: AbortSignal): Promise<ProcessOutcome> {
    const { stderr: _stderr, ...outcome } = await this.#spawn(dir, limits, signal, undefined, false);
    return outcome;
  }

  #spawn(
    dir: string,
    limits: SandboxLimits,
    signal: AbortSignal,
    inner: string[] | undefined,
    keepStderr: boolean,
  ): Promise<ProcessOutcome & { stderr: string }> {
    const { file, args } = this.commandFor(dir, limits, inner);
    const started = performance.now();
    return new Promise((resolve, reject) => {
      let timedOut = false;
      let aborted = false;
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let stderr = '';
      const child = spawn(file, args, {
        cwd: this.isolated ? '/' : dir,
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
        // Only the self-check keeps stderr (no task data reaches it); a job's stderr may echo its input.
        if (keepStderr && stderr.length < 8192) stderr += b.toString('utf8');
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
            strays = await sweep(this.uid, this.gid, this.#bins);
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
          stderr,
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
