import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  databaseExists,
  dbmateInvocation,
  dropDatabase,
  ensureRoles,
  migrate,
  resetRefusal,
  withDatabase,
} from '../src/platform/dbadmin';
import { testUrls } from './helpers/test-db';

// Database administration for development and CI (review findings data-ops-01 and data-ops-16):
// `db:bootstrap --reset` refuses anything that may hold real data, clears the old witness files, and
// a role whose password no longer matches its URL is named at once.

const scratch: string[] = [];
const scratchDirs: string[] = [];

afterAll(async () => {
  const { admin } = testUrls();
  for (const name of scratch) await dropDatabase(admin, name);
  for (const dir of scratchDirs) await rm(dir, { recursive: true, force: true });
});

async function scratchDatabase(): Promise<{ name: string; env: Record<string, string> }> {
  const { admin, roles } = testUrls();
  const name = `tema_reset_${randomBytes(4).toString('hex')}`;
  scratch.push(name);
  await createDatabase(admin, name);
  return {
    name,
    env: {
      DATABASE_ADMIN_URL: admin,
      DATABASE_OWNER_URL: withDatabase(roles.owner, name),
      DATABASE_APP_URL: withDatabase(roles.app, name),
      DATABASE_AUTH_URL: withDatabase(roles.auth, name),
      DATABASE_AUDITOR_URL: withDatabase(roles.auditor, name),
    },
  };
}

function bootstrapReset(env: Record<string, string>) {
  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${path.dirname(process.execPath)}:${process.env.PATH ?? ''}`,
  };
  // The test case decides NODE_ENV and TEMA_DEPLOYMENT, not the test runner's own environment.
  Reflect.deleteProperty(childEnv, 'NODE_ENV');
  Reflect.deleteProperty(childEnv, 'TEMA_DEPLOYMENT');
  Object.assign(childEnv, env);
  return spawnSync(path.resolve('node_modules/.bin/tsx'), ['src/cli/db-bootstrap.ts', '--reset'], {
    encoding: 'utf8',
    env: childEnv,
    timeout: 60_000,
  });
}

describe('resetRefusal', () => {
  it.each([
    [{ NODE_ENV: 'production', TEMA_DEPLOYMENT: 'development' }, /NODE_ENV is production/],
    [{ TEMA_DEPLOYMENT: 'production' }, /TEMA_DEPLOYMENT is production/],
    [{ TEMA_DEPLOYMENT: 'staging' }, /TEMA_DEPLOYMENT is staging/],
    [{ NODE_ENV: 'development' }, /not set/],
    [{}, /not set/],
    [{ TEMA_DEPLOYMENT: 'pilot' }, /TEMA_DEPLOYMENT is pilot/],
  ])('refuses %o', (source, reason) => {
    expect(resetRefusal(source)).toMatch(reason);
  });

  it.each(['development', 'test', 'demo'])('allows %s', (deployment) => {
    expect(resetRefusal({ TEMA_DEPLOYMENT: deployment, NODE_ENV: 'development' })).toBeNull();
  });
});

describe('db:bootstrap --reset', () => {
  it('keeps a database of a production or staging deployment, whatever NODE_ENV says', async () => {
    const { admin } = testUrls();
    const db = await scratchDatabase();
    const cases: Array<Record<string, string>> = [
      { TEMA_DEPLOYMENT: 'production' },
      { TEMA_DEPLOYMENT: 'staging', NODE_ENV: 'development' },
      { TEMA_DEPLOYMENT: 'development', NODE_ENV: 'production' },
    ];
    for (const extra of cases) {
      const r = bootstrapReset({ ...db.env, ...extra });
      expect(r.status, `${JSON.stringify(extra)}\n${r.stdout}\n${r.stderr}`).toBe(2);
      expect(r.stderr).toMatch(/--reset refused/);
      expect(await databaseExists(admin, db.name)).toBe(true);
    }
  });

  it('recreates a development database and removes only the witness files of the old one', async () => {
    const { admin } = testUrls();
    const db = await scratchDatabase();
    const witnessDir = await mkdtemp(path.join(tmpdir(), 'tema-reset-witness-'));
    scratchDirs.push(witnessDir);
    const old = `2026-12-12T020000.000Z-${'a'.repeat(64)}.json`;
    await writeFile(path.join(witnessDir, old), '{}');
    await writeFile(path.join(witnessDir, 'notes.json'), '{}');
    const r = bootstrapReset({ ...db.env, TEMA_DEPLOYMENT: 'test', AUDIT_WITNESS_DIR: witnessDir });
    expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
    expect(r.stdout).toMatch(/removed 1 witness files/);
    expect(await databaseExists(admin, db.name)).toBe(true);
    expect(await readdir(witnessDir)).toEqual(['notes.json']);
  });
});

describe('ensureRoles', () => {
  it('names a role whose password no longer matches its configured URL', async () => {
    const { admin, roles } = testUrls();
    const wrong = new URL(roles.app);
    wrong.password = 'not-the-password';
    await expect(ensureRoles(admin, { ...roles, app: wrong.toString() })).rejects.toThrow(
      /role tema_app exists with a different password/,
    );
    await expect(ensureRoles(admin, roles)).resolves.toBeUndefined();
  });
});

// Security check SEC-F09: the owner's password must not appear on dbmate's command line, where any local
// user can read it in the process list. Before the fix migrate() ran `dbmate --url <owner URL> …`; a
// fake dbmate recorded the marker in its arguments (docs/research/12-stage-1-spikes.md).
describe('migrate() and the owner password', () => {
  const OWNER_URL = 'postgres://tema_owner:ARGVMARK@127.0.0.1:1/tema';

  it('passes the owner URL in DATABASE_URL and never as an argument', () => {
    const source: NodeJS.ProcessEnv = {
      NODE_ENV: 'test',
      PATH: '/usr/bin',
      DATABASE_URL: 'postgres://someone-else@h/db',
    };
    const { args, env } = dbmateInvocation(OWNER_URL, ['up'], source);
    expect(args.join(' ')).not.toContain('ARGVMARK');
    expect(args).not.toContain('--url');
    expect(args).toEqual(['--migrations-dir', 'db/migrations', '--no-dump-schema', '--wait', 'up']);
    expect(env.DATABASE_URL).toBe(OWNER_URL);
    expect(env.PATH).toBe('/usr/bin');
    // The caller's environment is not changed.
    expect(source.DATABASE_URL).toBe('postgres://someone-else@h/db');
  });

  it('runs dbmate with the password in its environment only (fake dbmate)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'fake-dbmate-'));
    scratchDirs.push(dir);
    await mkdir(path.join(dir, 'node_modules', '.bin'), { recursive: true });
    const bin = path.join(dir, 'node_modules', '.bin', 'dbmate');
    await writeFile(
      bin,
      '#!/bin/sh\nprintf "%s\\n" "$*" > "$FAKE_DBMATE_OUT/argv"\nprintf "%s\\n" "$DATABASE_URL" > "$FAKE_DBMATE_OUT/url"\n',
    );
    await chmod(bin, 0o755);
    const cwd = process.cwd();
    process.env.FAKE_DBMATE_OUT = dir;
    try {
      process.chdir(dir);
      migrate(OWNER_URL);
    } finally {
      process.chdir(cwd);
      delete process.env.FAKE_DBMATE_OUT;
    }
    const argv = await readFile(path.join(dir, 'argv'), 'utf8');
    expect(argv).not.toContain('ARGVMARK');
    expect(argv.trim()).toBe('--migrations-dir db/migrations --no-dump-schema --wait up');
    expect((await readFile(path.join(dir, 'url'), 'utf8')).trim()).toBe(OWNER_URL);
  });
});
