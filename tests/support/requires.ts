import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// What a test needs from the machine (docs/plans/stage-1.md §F.0, "Where a test runs").
//
//   describe.skipIf(!requires('tesseract'))('OCR', () => { … });
//
// `requires(...needs)` probes each need once per process. When one is missing it prints the reason and
// returns false, so the test is skipped visibly, never silently. In CI (TEMA_CI=1) a missing need throws
// instead, which fails the test file, unless tests/support/here-only.json declares that file and need.
// A declared entry names the CI job that proves the same behaviour (`provedBy`); in that job
// (TEMA_CI_JOB) the need must be met, so the entry cannot hide the test everywhere. The last step of
// every CI job (scripts/ci/no-skips.mjs) fails on any skipped test the list does not declare.

export type Need =
  | 'docker'
  | 'docker-cli'
  | 'clamd'
  | 's3'
  | 'tesseract'
  | 'ffmpeg'
  | 'soffice'
  | 'unshare'
  | 'root'
  | 'unprivileged'
  | 'models'
  | 'pgvector'
  | 'chromium'
  | 'private-pack';

export interface HereOnlyEntry {
  /** Test file, relative to the repository root. */
  file: string;
  need: Need;
  /** The skipped test's full name, or the name of its describe block (the no-skip step matches a prefix). */
  test: string;
  /** The CI job that proves the same behaviour, or null when no job can (then acceptedException is required). */
  provedBy: string | null;
  reason: string;
  /** Required when provedBy is null: who owns the check, where it is proved instead, and since when. */
  acceptedException?: { owner: string; proof: string; recorded: string };
}

/** CI jobs that can prove an entry; the same list as CI_JOBS in scripts/ci/no-skips.mjs. */
export const CI_JOBS = ['check', 'e2e', 'compose-smoke'] as const;

/**
 * Why an entry is not valid, or null: it names a CI job, or it is an accepted exception with an owner
 * (a role), where it is proved, and the date it was recorded. The same rule as entryProblem in
 * scripts/ci/no-skips.mjs (review of slice 1.1: a null provedBy used to excuse a skip with no owner).
 */
export function entryProblem(e: HereOnlyEntry): string | null {
  const where = `${e.file} ${e.need}`;
  if (e.provedBy === null) {
    const x = e.acceptedException;
    if (!x) return `${where}: provedBy is null but the entry is not an accepted exception`;
    if (typeof x.owner !== 'string' || x.owner.trim().length < 3)
      return `${where}: the accepted exception names no owner`;
    if (typeof x.proof !== 'string' || x.proof.trim().length < 20) {
      return `${where}: the accepted exception says not where it is proved`;
    }
    if (!/^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(x.recorded ?? '')) {
      return `${where}: the accepted exception has no recorded date (YYYY-MM-DD)`;
    }
    return null;
  }
  if (!(CI_JOBS as readonly string[]).includes(e.provedBy)) return `${where}: provedBy names no CI job`;
  if (e.acceptedException !== undefined) return `${where}: a CI job proves it, so it is not an exception`;
  return null;
}

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HERE_ONLY_FILE = path.join(ROOT, 'tests', 'support', 'here-only.json');

/** The private co-brand pack: deployment data, git-ignored, never on GitHub (docs/OPERATIONS.md). */
export const PRIVATE_PACK_FILE = path.join(ROOT, 'docs', 'private', 'brand', 'cobrand.json');

type Probe = () => string | null;

function run(cmd: string, args: string[], timeoutMs = 20_000): { ok: boolean; detail: string } {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.error) return { ok: false, detail: (r.error as NodeJS.ErrnoException).code ?? r.error.message };
  if (r.status !== 0) return { ok: false, detail: `exit ${r.status ?? r.signal}` };
  return { ok: true, detail: '' };
}

const command =
  (cmd: string, args: string[], what: string): Probe =>
  () => {
    const r = run(cmd, args);
    return r.ok ? null : `${what} (\`${[cmd, ...args].join(' ')}\`: ${r.detail})`;
  };

function chromiumPath(): string | null {
  // Playwright's own build (loaded only when this need is probed), else TEMA_TEST_CHROMIUM.
  const { chromium } = createRequire(import.meta.url)('@playwright/test') as {
    chromium: { executablePath(): string };
  };
  const own = chromium.executablePath();
  if (own && existsSync(own)) return own;
  const other = process.env.TEMA_TEST_CHROMIUM;
  return other && existsSync(other) ? other : null;
}

const PROBES: Record<Need, Probe> = {
  docker: command('docker', ['info', '--format', '{{.ServerVersion}}'], 'no Docker daemon'),
  'docker-cli': command('docker', ['compose', 'version'], 'no Docker CLI with Compose'),
  clamd: () => {
    const socket = process.env.CLAMD_SOCKET ?? '/var/run/clamav/clamd.ctl';
    return existsSync(socket) && statSync(socket).isSocket() ? null : `no clamd socket at ${socket}`;
  },
  s3: () => (process.env.S3_ENDPOINT ? null : 'no S3-compatible store (S3_ENDPOINT is not set)'),
  tesseract: command('tesseract', ['--version'], 'no Tesseract'),
  ffmpeg: command('ffmpeg', ['-version'], 'no ffmpeg'),
  soffice: command('soffice', ['--version'], 'no LibreOffice (soffice)'),
  unshare: command(
    'unshare',
    ['-n', 'true'],
    'no network namespace (`unshare -n` needs root or user namespaces)',
  ),
  root: () => (process.getuid?.() === 0 ? null : 'not running as root'),
  unprivileged: () => (process.getuid?.() === 0 ? 'running as root, so file permissions do not apply' : null),
  models: () => {
    const dir = process.env.TEMA_MODELS_DIR;
    return dir && existsSync(dir) ? null : 'no model directory (TEMA_MODELS_DIR is not set or missing)';
  },
  pgvector: () => {
    const url = process.env.DATABASE_ADMIN_URL;
    if (!url) return 'no DATABASE_ADMIN_URL to ask for the vector extension';
    const r = spawnSync(
      'psql',
      [url, '-tAc', "select 1 from pg_available_extensions where name = 'vector'"],
      {
        encoding: 'utf8',
        timeout: 20_000,
      },
    );
    if (r.error || r.status !== 0)
      return `cannot ask the database for pgvector (psql: ${r.error?.message ?? `exit ${r.status}`})`;
    return r.stdout.trim() === '1' ? null : 'the database server has no vector extension';
  },
  chromium: () =>
    chromiumPath() ? null : 'no Chromium (`pnpm exec playwright install chromium` or TEMA_TEST_CHROMIUM)',
  'private-pack': () =>
    existsSync(PRIVATE_PACK_FILE)
      ? null
      : 'no private co-brand pack (deployment data, never in the repository)',
};

const cache = new Map<Need, string | null>();

/** The reason `need` is missing on this machine, or null when it is met. Probed once per process. */
export function missing(need: Need): string | null {
  if (!cache.has(need)) cache.set(need, PROBES[need]());
  return cache.get(need) ?? null;
}

export function hereOnly(): HereOnlyEntry[] {
  return JSON.parse(readFileSync(HERE_ONLY_FILE, 'utf8')) as HereOnlyEntry[];
}

/** The test file that called requires(), relative to the repository root. */
function callerFile(): string {
  const stack = new Error().stack?.split('\n') ?? [];
  for (const line of stack.slice(1)) {
    const m = /(?:file:\/\/)?(\/[^\s():]+\.(?:ts|tsx|mts|js|mjs)):\d+:\d+/.exec(line);
    if (!m?.[1]) continue;
    const file = m[1];
    if (file.endsWith('/tests/support/requires.ts')) continue;
    return path.relative(ROOT, file).split(path.sep).join('/');
  }
  return '(unknown)';
}

export class MissingNeedError extends Error {
  constructor(file: string, need: Need, reason: string) {
    super(
      `${file} requires ${need}: ${reason}. In CI a test may skip only when tests/support/here-only.json declares it.`,
    );
    this.name = 'MissingNeedError';
  }
}

/**
 * True when every need is met. Otherwise prints why and returns false (the caller skips), or throws in
 * CI unless the file and need are declared in tests/support/here-only.json for a job other than this one.
 */
export function requires(...needs: Need[]): boolean {
  return decide(callerFile(), needs, {
    env: process.env,
    missingOf: missing,
    entries: hereOnly,
    warn: console.warn,
  });
}

export interface DecideOptions {
  env: Readonly<Record<string, string | undefined>>;
  missingOf: (need: Need) => string | null;
  entries: () => readonly HereOnlyEntry[];
  warn: (line: string) => void;
}

/** The rule behind requires(), for a given caller file; tests/requires.test.ts drives it directly. */
export function decide(file: string, needs: readonly Need[], o: DecideOptions): boolean {
  const ci = o.env.TEMA_CI === '1';
  const job = o.env.TEMA_CI_JOB || null;
  let ok = true;
  for (const need of needs) {
    const reason = o.missingOf(need);
    if (reason === null) continue;
    ok = false;
    if (ci) {
      // An entry that breaks the rules (entryProblem) excuses nothing.
      const entry = o.entries().find((e) => e.file === file && e.need === need && entryProblem(e) === null);
      if (!entry || (job !== null && entry.provedBy === job)) throw new MissingNeedError(file, need, reason);
      const by = entry.provedBy ?? `no CI job; accepted exception owned by ${entry.acceptedException?.owner}`;
      o.warn(`[requires] ${file}: skipped here (${need}: ${reason}); declared here-only, proved by ${by}`);
    } else {
      o.warn(`[requires] ${file}: skipped (${need}: ${reason})`);
    }
  }
  return ok;
}
