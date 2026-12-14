import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// scripts/ci/heavy-jobs.sh, the path filter of the CI workflow (review of slice 1.1): the heavy jobs may
// be skipped only for documentation changes since a commit that both heavy jobs proved, found through the
// Actions API. Before the review the base was the previous push, so a docs-only push after a cancelled or
// failed run skipped e2e and compose-smoke for code they never ran on. Here a fake API answers on
// 127.0.0.1 and a local repository stands in for GitHub. All data is fictional.

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'ci', 'heavy-jobs.sh');
const REPO = 'example/tema';
const E2E = 'end-to-end (Playwright, Chromium)';
const SMOKE = 'container run (compose smoke)';

const dir = mkdtempSync(path.join(tmpdir(), 'heavy-jobs-'));
const remote = path.join(dir, 'remote');
const commits: Record<'c0' | 'c1' | 'c2' | 'c3', string> = { c0: '', c1: '', c2: '', c3: '' };

function git(...args: string[]): string {
  return execFileSync('git', ['-C', remote, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'ci-test',
      GIT_AUTHOR_EMAIL: 'ci-test@example.invalid',
      GIT_COMMITTER_NAME: 'ci-test',
      GIT_COMMITTER_EMAIL: 'ci-test@example.invalid',
    },
  }).trim();
}

function commit(file: string, text: string, message: string): string {
  writeFileSync(path.join(remote, file), text);
  git('add', '-A');
  git('commit', '-q', '-m', message);
  return git('rev-parse', 'HEAD');
}

interface Run {
  id: number;
  sha: string;
  created: string;
  repo?: string;
  jobs: Record<string, string>;
}

let runs: Run[] = [];
let failApi = false;
const requests: IncomingMessage[] = [];
let server: Server;
let apiUrl = '';

beforeAll(async () => {
  execFileSync('git', ['init', '-q', '-b', 'main', remote]);
  // A local remote serves a commit by its SHA only when allowed; GitHub does (CI fetches by SHA).
  git('config', 'uploadpack.allowAnySHA1InWant', 'true');
  execFileSync('mkdir', ['-p', path.join(remote, 'src'), path.join(remote, 'docs')]);
  writeFileSync(path.join(remote, 'docs', 'guide.md'), 'guide v0\n');
  commits.c0 = commit('src/app.ts', 'export const v = 0;\n', 'c0');
  commits.c1 = commit('src/app.ts', 'export const v = 1;\n', 'c1: code');
  commits.c2 = commit('docs/guide.md', 'guide v2\n', 'c2: documentation only');
  commits.c3 = commit('src/app.ts', 'export const v = 3;\n', 'c3: code');

  server = createServer((req, res) => {
    requests.push(req);
    const url = new URL(req.url ?? '/', 'http://localhost');
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (failApi) return send(500, { message: 'unavailable' });
    if (url.pathname === `/repos/${REPO}/actions/workflows/ci.yml/runs`) {
      return send(200, {
        total_count: runs.length,
        workflow_runs: runs.map((r) => ({
          id: r.id,
          head_sha: r.sha,
          created_at: r.created,
          status: 'completed',
          head_repository: { full_name: r.repo ?? REPO },
        })),
      });
    }
    const m = /^\/repos\/example\/tema\/actions\/runs\/(\d+)\/jobs$/.exec(url.pathname);
    const run = m ? runs.find((r) => String(r.id) === m[1]) : undefined;
    if (run) {
      return send(200, {
        jobs: Object.entries(run.jobs).map(([name, conclusion]) => ({
          name,
          status: 'completed',
          conclusion,
        })),
      });
    }
    return send(404, { message: 'Not Found' });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  apiUrl = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server?.close(() => resolve()));
  rmSync(dir, { recursive: true, force: true });
});

const proven = {
  'lint, types, i18n, tests, dependency audit': 'success',
  [E2E]: 'success',
  [SMOKE]: 'success',
};

/** Runs the script for `sha` (asynchronously, so the fake API in this process can answer). */
async function decide(
  sha: string,
  opts: { event?: string; branch?: string } = {},
): Promise<{ heavy: string; base: string; out: string }> {
  requests.length = 0;
  const output = path.join(dir, `out-${Math.random().toString(36).slice(2)}`);
  writeFileSync(output, '');
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: 'test',
    PATH: process.env.PATH ?? '/usr/bin:/bin',
    HOME: dir,
    EVENT: opts.event ?? 'push',
    BRANCH: opts.branch ?? 'feature/x',
    TOKEN: 'fictional-token',
    GITHUB_REPOSITORY: REPO,
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: '9000',
    GITHUB_OUTPUT: output,
    API_URL: apiUrl,
    GIT_REMOTE: remote,
  };
  const out = await new Promise<string>((resolve, reject) => {
    execFile('bash', [SCRIPT], { env, encoding: 'utf8', timeout: 30_000 }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${error.message}\n${stdout}\n${stderr}`));
      else resolve(stdout + stderr);
    });
  });
  const values = Object.fromEntries(
    readFileSync(output, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  );
  return { heavy: values.heavy ?? '', base: values.base ?? '', out };
}

describe('the path filter of the heavy jobs', () => {
  it('runs them after a cancelled run, even for a documentation-only push', async () => {
    // c1 changed code; its run was cancelled before the heavy jobs finished; c2 changes docs only.
    runs = [
      { id: 3, sha: commits.c1, created: '2026-12-14T03:00:00Z', jobs: { ...proven, [E2E]: 'cancelled' } },
      { id: 2, sha: commits.c0, created: '2026-12-14T02:00:00Z', jobs: proven },
    ];
    const r = await decide(commits.c2);
    expect(r.heavy).toBe('true');
    expect(r.base).toBe(commits.c0);
    expect(r.out).toContain('more than documentation changed');
    expect(r.out).toContain('src/app.ts');
  });

  it('runs them after a failed run, even for a documentation-only push', async () => {
    runs = [
      { id: 3, sha: commits.c1, created: '2026-12-14T03:00:00Z', jobs: { ...proven, [SMOKE]: 'failure' } },
      { id: 2, sha: commits.c0, created: '2026-12-14T02:00:00Z', jobs: proven },
    ];
    expect((await decide(commits.c2)).heavy).toBe('true');
  });

  it('runs them when no earlier run proved anything', async () => {
    runs = [
      { id: 3, sha: commits.c1, created: '2026-12-14T03:00:00Z', jobs: { ...proven, [E2E]: 'skipped' } },
    ];
    const r = await decide(commits.c2);
    expect(r.heavy).toBe('true');
    expect(r.base).toBe('');
    expect(r.out).toContain('no earlier run on feature/x in which both heavy jobs succeeded');
    runs = [];
    expect((await decide(commits.c2)).heavy).toBe('true');
  });

  it('skips them for documentation-only changes since a commit both heavy jobs proved', async () => {
    runs = [{ id: 3, sha: commits.c1, created: '2026-12-14T03:00:00Z', jobs: proven }];
    const r = await decide(commits.c2);
    expect(r.heavy).toBe('false');
    expect(r.base).toBe(commits.c1);
    expect(r.out).toContain('only documentation changed');
    // The token goes in a header, and the branch is the one asked about.
    const list = requests.find((q) => q.url?.includes('/actions/workflows/ci.yml/runs'));
    expect(list?.headers.authorization).toBe('Bearer fictional-token');
    expect(list?.url).toContain('branch=feature%2Fx');
    expect(list?.url).toContain('status=completed');
  });

  it('runs them when code changed since the proven commit', async () => {
    runs = [{ id: 3, sha: commits.c2, created: '2026-12-14T03:00:00Z', jobs: proven }];
    expect((await decide(commits.c3)).heavy).toBe('true');
  });

  it('takes the newest proven run, never this run and never a fork’s', async () => {
    runs = [
      { id: 9000, sha: commits.c1, created: '2026-12-14T05:00:00Z', jobs: proven },
      { id: 5, sha: commits.c1, created: '2026-12-14T04:00:00Z', repo: 'someone/fork', jobs: proven },
      { id: 2, sha: commits.c0, created: '2026-12-14T02:00:00Z', jobs: proven },
    ];
    const r = await decide(commits.c2);
    expect(r.base).toBe(commits.c0);
    expect(r.heavy).toBe('true');
  });

  it('runs them when the API fails or the proven commit cannot be fetched', async () => {
    runs = [{ id: 3, sha: commits.c1, created: '2026-12-14T03:00:00Z', jobs: proven }];
    failApi = true;
    try {
      const r = await decide(commits.c2);
      expect(r.heavy).toBe('true');
      expect(r.out).toContain('could not be read');
    } finally {
      failApi = false;
    }
    runs = [{ id: 3, sha: 'f'.repeat(40), created: '2026-12-14T03:00:00Z', jobs: proven }];
    const r = await decide(commits.c2);
    expect(r.heavy).toBe('true');
    expect(r.out).toContain('could not be fetched');
  });

  it('runs them for a schedule run without asking the API', async () => {
    runs = [{ id: 3, sha: commits.c1, created: '2026-12-14T03:00:00Z', jobs: proven }];
    const r = await decide(commits.c2, { event: 'schedule' });
    expect(r.heavy).toBe('true');
    expect(requests).toHaveLength(0);
  });

  it('names the heavy jobs as the workflow does, and the workflow lets the filter read runs', () => {
    const ci = readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ci).toContain(
      `    name: ${E2E}\n    needs: [check, changes]\n    if: needs.changes.outputs.heavy == 'true'`,
    );
    expect(ci).toContain(
      `    name: ${SMOKE}\n    needs: changes\n    if: needs.changes.outputs.heavy == 'true'`,
    );
    const script = readFileSync(SCRIPT, 'utf8');
    expect(script).toContain(`PROOF_JOBS="\${PROOF_JOBS:-${E2E}\n${SMOKE}}"`);
    const changes = ci.slice(ci.indexOf('  changes:\n'), ci.indexOf('  check:\n'));
    expect(changes).toContain('    permissions:\n      contents: read\n      actions: read\n');
    expect(changes).toContain('run: bash scripts/ci/heavy-jobs.sh');
    // The top-level permissions stay read-only for contents and grant nothing else.
    expect(ci).toMatch(/^permissions:\n {2}contents: read\n\n/m);
  });
});
