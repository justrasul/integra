import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { requires } from './support/requires';

// The one-command container run (compose.yaml, Dockerfile) is the template for the pilot deployment
// (docs/ARCHITECTURE.md §6). These checks read the files; no image is built and no daemon is needed.

const root = path.resolve(import.meta.dirname, '..');

/** The Dockerfile instructions of one stage, continuation lines joined. */
function stage(name: string): string[] {
  const lines = readFileSync(path.join(root, 'Dockerfile'), 'utf8').replace(/\\\n/g, ' ').split('\n');
  const start = lines.findIndex((l) => new RegExp(`^FROM\\s.+\\sAS\\s${name}\\s*$`, 'i').test(l));
  expect(start, `stage ${name}`).toBeGreaterThanOrEqual(0);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^FROM\s/i.test(l));
  return (end === -1 ? rest : rest.slice(0, end)).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
}

describe('Dockerfile', () => {
  it('gives the witness directory to the unprivileged user before switching to it (tools stage)', () => {
    const tools = stage('tools');
    const user = tools.findIndex((l) => /^USER\s+node\b/.test(l));
    const chown = tools.findIndex(
      (l) => /^RUN\s/.test(l) && /mkdir -p \/witness\b/.test(l) && /chown node:node \/witness\b/.test(l),
    );
    expect(user).toBeGreaterThanOrEqual(0);
    expect(chown).toBeGreaterThanOrEqual(0);
    expect(chown).toBeLessThan(user);
  });
});

describe('Docker build context (.dockerignore)', () => {
  // `next build` in the build stage type-checks every file tsconfig.json includes. A kept file that
  // imports from a left-out directory breaks the image build, which only the container run in CI
  // (job compose-smoke) would otherwise show: tests/prototype-build.test.ts importing design/ did so
  // when the build was first reproduced on 2026-12-13.
  const ignored = readFileSync(path.join(root, '.dockerignore'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#') && !l.startsWith('!'));
  const leftOut = (rel: string) =>
    ignored.some(
      (p) => rel === p || rel.startsWith(`${p}/`) || (p.startsWith('**/*') && rel.endsWith(p.slice(4))),
    );

  /** Source files the image build receives: tracked or new, not git-ignored (so not generated). */
  function keptSources(): string[] {
    const r = spawnSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(r.status, r.stderr).toBe(0);
    return r.stdout.split('\0').filter((f) => /\.(ts|tsx|mts|mjs)$/.test(f) && !leftOut(f));
  }

  it('leaves out tests, end-to-end tests, test tooling, design and secrets', () => {
    for (const p of [
      'tests',
      'e2e',
      'playwright.config.ts',
      'vitest.config.ts',
      'design',
      'docs/private',
      '.env',
    ]) {
      expect(ignored, p).toContain(p);
    }
  });

  it('keeps no source file that imports from a left-out path', () => {
    const files = keptSources();
    expect(files).toContain('src/app/api/health/route.ts');
    expect(files).toContain('next.config.ts');
    const bad: string[] = [];
    for (const file of files) {
      const text = readFileSync(path.join(root, file), 'utf8');
      for (const m of text.matchAll(/(?:from|import)\s*\(?\s*['"](\.{1,2}\/[^'"]+)['"]/g)) {
        const target = path.relative(root, path.resolve(root, path.dirname(file), m[1] ?? ''));
        if (leftOut(target.split(path.sep).join('/'))) bad.push(`${file} -> ${m[1]}`);
      }
    }
    expect(bad).toEqual([]);
  });
});

/**
 * What scripts/dev-up.sh writes to .env.compose.local, with placeholder values: the secrets, and what the
 * installation is (TEMA_DEPLOYMENT, TEMA_DEMO). compose.yaml has no default for any of them (SEC-F08).
 */
const COMPOSE_SECRETS: Record<string, string> = {
  POSTGRES_PASSWORD: 'p',
  TEMA_OWNER_PASSWORD: 'p',
  TEMA_APP_PASSWORD: 'p',
  TEMA_AUTH_PASSWORD: 'p',
  TEMA_AUDITOR_PASSWORD: 'p',
  TEMA_WORKER_PASSWORD: 'w',
  TEMA_QUEUE_PASSWORD: 'q',
  AUTH_SECRET: 's',
  NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: 'k',
  TEMA_DEPLOYMENT: 'demo',
  TEMA_DEMO: '1',
};

/** Runs `docker compose config` with only `vars` in the env file; null when the docker CLI is missing. */
function composeConfig(
  vars: Record<string, string>,
): { status: number | null; stdout: string; stderr: string } | null {
  const dir = mkdtempSync(path.join(tmpdir(), 'tema-compose-'));
  const envFile = path.join(dir, 'compose.env');
  writeFileSync(
    envFile,
    Object.entries(vars)
      .map(([k, v]) => `${k}=${v}`)
      .join('\n'),
  );
  // Only PATH and HOME from this process: a secret exported in the shell must not fill a gap.
  const r = spawnSync(
    'docker',
    ['compose', '--env-file', envFile, '-f', path.join(root, 'compose.yaml'), 'config', '--format', 'json'],
    {
      encoding: 'utf8',
      timeout: 30_000,
      env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' },
    },
  );
  rmSync(dir, { recursive: true, force: true });
  if (r.error) return null;
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

const rendered = composeConfig(COMPOSE_SECRETS);
const compose = rendered?.status === 0 ? (JSON.parse(rendered.stdout) as Record<string, unknown>) : null;

interface Service {
  environment?: Record<string, string>;
  volumes?: { source?: string; target?: string; read_only?: boolean }[];
  stop_grace_period?: string;
}

// Skipped only where the docker CLI is missing (reason printed; CI must have it); a compose file that does
// not render fails.
describe.skipIf(!requires('docker-cli'))('compose.yaml (rendered by docker compose config)', () => {
  const services = (compose?.services ?? {}) as Record<string, Service>;

  it('renders with the secrets scripts/dev-up.sh generates', () => {
    expect(rendered?.status, rendered?.stderr).toBe(0);
  });

  it('refuses to render without any one of those secrets, or without saying what the installation is (SEC-F08)', () => {
    for (const name of Object.keys(COMPOSE_SECRETS)) {
      const { [name]: _left, ...rest } = COMPOSE_SECRETS;
      const r = composeConfig(rest);
      expect(r?.status, name).not.toBe(0);
      expect(r?.stderr, name).toContain(name);
    }
  });

  it('passes what the installation is to every process, as given', () => {
    for (const name of ['setup', 'app', 'worker']) {
      expect(services[name]?.environment?.TEMA_DEPLOYMENT, name).toBe('demo');
      expect(services[name]?.environment?.TEMA_DEMO, name).toBe('1');
    }
  });

  it('gives the worker its own role and none of the web secrets (SEC-F12)', () => {
    const worker = services.worker?.environment ?? {};
    expect(new URL(worker.DATABASE_WORKER_URL ?? 'x:').username).toBe('tema_worker');
    // pg-boss and the outbox dispatcher run as the queue role; the web app holds no queue credential.
    expect(new URL(worker.DATABASE_QUEUE_URL ?? 'x:').username).toBe('tema_queue');
    expect(Object.keys(services.app?.environment ?? {})).not.toContain('DATABASE_QUEUE_URL');
    for (const key of [
      'AUTH_SECRET',
      'DATABASE_AUTH_URL',
      'NEXT_SERVER_ACTIONS_ENCRYPTION_KEY',
      'TEMA_DEMO_PASSWORD',
    ]) {
      expect(Object.keys(worker), key).not.toContain(key);
    }
    expect(Object.keys(services.app?.environment ?? {})).not.toContain('DATABASE_WORKER_URL');
    expect(Object.keys(services.setup?.environment ?? {})).toContain('DATABASE_WORKER_URL');
    expect(Object.keys(services.setup?.environment ?? {})).toContain('DATABASE_QUEUE_URL');
  });

  it('gives the superuser and schema-owner URLs to the one-off setup job only', () => {
    const holders = Object.entries(services)
      .filter(([, s]) =>
        Object.keys(s.environment ?? {}).some(
          (k) => k === 'DATABASE_ADMIN_URL' || k === 'DATABASE_OWNER_URL',
        ),
      )
      .map(([name]) => name);
    expect(holders).toEqual(['setup']);
    for (const name of ['app', 'worker']) {
      const values = Object.values(services[name]?.environment ?? {}).join('\n');
      expect(values, name).not.toMatch(/\/\/(postgres|tema_owner):/);
    }
  });

  it('mounts the witness volume for the worker and, read-only, for the web app', () => {
    const mount = (name: string) => services[name]?.volumes?.find((v) => v.target === '/witness');
    expect(mount('worker')).toMatchObject({ source: 'witness' });
    expect(mount('worker')?.read_only).not.toBe(true);
    expect(mount('app')).toMatchObject({ source: 'witness', read_only: true });
  });

  it('lets the worker finish its 30-second graceful stop', () => {
    const grace = services.worker?.stop_grace_period ?? '';
    const seconds = /^(\d+)s$/.exec(grace)?.[1];
    expect(Number(seconds)).toBeGreaterThan(30);
  });
});
