import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DEPLOYMENTS, FICTIONAL_DATA_DEPLOYMENTS, resolveDeployment } from '../src/platform/deployment';
import { env, resetEnvForTests, workerEnv } from '../src/platform/env';

// The environment check (src/platform/env.ts, src/platform/deployment.ts; review of slice 1.1). Unit
// test, no database. Security check findings fixed here: SEC-F02 (demo mode refused outside an
// allow-list, not only in production), SEC-F06 (passwords committed to the repository refused outside
// development and test), SEC-F11 (a deployment that may hold real data brings its own server-action key);
// and the worker default: TEMA_DEPLOYMENT must be set, with no fallback to NODE_ENV but the test runner's.
// All values are fictional.

const root = path.resolve(import.meta.dirname, '..');
const saved = { ...process.env };

afterEach(() => {
  process.env = { ...saved };
  resetEnvForTests();
});

const KEY = Buffer.alloc(32, 7).toString('base64');
const SECRET = 'a-session-secret-that-is-not-committed-anywhere-0123';
const url = (role: string, password = `strong-${role}-0123456789`) =>
  `postgres://${role}:${password}@db.example.test:5432/tema`;

/** A complete environment with strong secrets; `over` replaces or (with undefined) removes variables. */
function setEnv(over: Record<string, string | undefined> = {}): void {
  const vars: Record<string, string | undefined> = {
    PATH: saved.PATH,
    DATABASE_APP_URL: url('tema_app'),
    DATABASE_AUTH_URL: url('tema_auth'),
    DATABASE_AUDITOR_URL: url('tema_auditor'),
    DATABASE_WORKER_URL: url('tema_worker'),
    DATABASE_QUEUE_URL: url('tema_queue'),
    AUTH_SECRET: SECRET,
    NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: KEY,
    TEMA_DEMO: '0',
    ...over,
  };
  process.env = {} as NodeJS.ProcessEnv;
  for (const [k, v] of Object.entries(vars)) if (v !== undefined) process.env[k] = v;
  resetEnvForTests();
}

const both = [
  ['env', () => env()],
  ['workerEnv', () => workerEnv()],
] as const;

describe('TEMA_DEPLOYMENT', () => {
  it('must be set: no fallback to NODE_ENV, except that the test runner is test', () => {
    for (const nodeEnv of ['development', 'production', undefined]) {
      setEnv({ NODE_ENV: nodeEnv, TEMA_DEPLOYMENT: undefined });
      for (const [name, read] of both)
        expect(read, `${name} ${nodeEnv}`).toThrow(/TEMA_DEPLOYMENT is not set/);
    }
    setEnv({ NODE_ENV: 'test', TEMA_DEPLOYMENT: undefined });
    for (const [, read] of both) expect(read().TEMA_DEPLOYMENT).toBe('test');
    expect(resolveDeployment({ NODE_ENV: 'development' }).problem).toMatch(/not set/);
    expect(resolveDeployment({ TEMA_DEPLOYMENT: ' ' }).problem).toMatch(/not set/);
    expect(resolveDeployment({ TEMA_DEPLOYMENT: 'qa' }).problem).toMatch(/TEMA_DEPLOYMENT is qa/);
  });

  it('refuses a name outside the list', () => {
    setEnv({ NODE_ENV: 'production', TEMA_DEPLOYMENT: 'qa' });
    for (const [name, read] of both) expect(read, name).toThrow(/TEMA_DEPLOYMENT/);
  });

  it('a demo built for production must run in demo mode', () => {
    setEnv({ NODE_ENV: 'production', TEMA_DEPLOYMENT: 'demo', TEMA_DEMO: '0' });
    for (const [name, read] of both) expect(read, name).toThrow(/needs TEMA_DEMO=1/);
    setEnv({ NODE_ENV: 'production', TEMA_DEPLOYMENT: 'demo', TEMA_DEMO: '1' });
    for (const [, read] of both) expect(read().TEMA_DEMO).toBe(true);
  });
});

describe('demo mode (SEC-F02)', () => {
  it('is allowed in development, test and demo only', () => {
    expect([...FICTIONAL_DATA_DEPLOYMENTS]).toEqual(['development', 'test', 'demo']);
    for (const deployment of DEPLOYMENTS) {
      setEnv({ NODE_ENV: 'production', TEMA_DEPLOYMENT: deployment, TEMA_DEMO: '1' });
      for (const [name, read] of both) {
        if ((FICTIONAL_DATA_DEPLOYMENTS as readonly string[]).includes(deployment)) {
          expect(read().TEMA_DEMO, `${name} ${deployment}`).toBe(true);
        } else {
          expect(read, `${name} ${deployment}`).toThrow(
            new RegExp(`TEMA_DEMO must not be enabled in a ${deployment} deployment`),
          );
        }
      }
    }
  });
});

describe('committed secrets (SEC-F06)', () => {
  /** Every password in a postgres:// URL of .env.example and the CI workflow. */
  function committedPasswords(): string[] {
    const found = new Set<string>();
    for (const file of ['.env.example', '.github/workflows/ci.yml']) {
      const text = readFileSync(path.join(root, file), 'utf8');
      for (const m of text.matchAll(/postgres(?:ql)?:\/\/[^:\s]+:([^@\s]+)@/g)) if (m[1]) found.add(m[1]);
    }
    return [...found].sort();
  }

  it('finds the committed passwords, including those of the worker and queue roles', () => {
    expect(committedPasswords()).toEqual(
      expect.arrayContaining([
        'app-dev',
        'app-ci',
        'worker-dev',
        'worker-ci',
        'queue-dev',
        'queue-ci',
        'postgres',
      ]),
    );
  });

  it('refuses every one of them in staging, production and demo, for the web app and the worker', () => {
    for (const password of committedPasswords()) {
      for (const deployment of ['staging', 'production', 'demo']) {
        for (const variable of ['DATABASE_APP_URL', 'DATABASE_WORKER_URL', 'DATABASE_QUEUE_URL']) {
          const role =
            variable === 'DATABASE_APP_URL'
              ? 'tema_app'
              : variable === 'DATABASE_WORKER_URL'
                ? 'tema_worker'
                : 'tema_queue';
          setEnv({
            NODE_ENV: 'production',
            TEMA_DEPLOYMENT: deployment,
            TEMA_DEMO: deployment === 'demo' ? '1' : '0',
            [variable]: url(role, password),
          });
          for (const [name, read] of both) {
            if (name === 'env' && variable !== 'DATABASE_APP_URL') continue;
            expect(read, `${name} ${deployment} ${variable} ${password}`).toThrow(
              new RegExp(`${variable}: the password is a placeholder committed to the repository`),
            );
          }
        }
      }
    }
  });

  it('names the variable, never the value', () => {
    setEnv({
      NODE_ENV: 'production',
      TEMA_DEPLOYMENT: 'production',
      DATABASE_APP_URL: url('tema_app', 'app-dev'),
    });
    expect(() => env()).toThrow(/DATABASE_APP_URL/);
    try {
      env();
    } catch (error) {
      expect(String(error)).not.toContain('app-dev');
    }
  });

  it('refuses a role without a password, a committed session secret and a filler secret', () => {
    setEnv({ TEMA_DEPLOYMENT: 'staging', DATABASE_AUTH_URL: 'postgres://tema_auth@db.example.test/tema' });
    expect(() => env()).toThrow(/DATABASE_AUTH_URL: the role has no password/);
    setEnv({ TEMA_DEPLOYMENT: 'staging', AUTH_SECRET: 'test-secret-for-access-tests-0123456789abcdef' });
    expect(() => env()).toThrow(/AUTH_SECRET: the value is a test secret/);
    setEnv({ TEMA_DEPLOYMENT: 'staging', AUTH_SECRET: 'ab'.repeat(20) });
    expect(() => env()).toThrow(/AUTH_SECRET: fewer than 8 distinct characters/);
  });

  it('accepts them in development and test', () => {
    for (const deployment of ['development', 'test']) {
      setEnv({
        TEMA_DEPLOYMENT: deployment,
        DATABASE_APP_URL: url('tema_app', 'app-dev'),
        DATABASE_WORKER_URL: url('tema_worker', 'worker-dev'),
        DATABASE_QUEUE_URL: url('tema_queue', 'queue-dev'),
        NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: undefined,
      });
      for (const [name, read] of both) expect(read().TEMA_DEPLOYMENT, name).toBe(deployment);
    }
  });
});

describe('server-action key (SEC-F11)', () => {
  it('is required, as 32 bytes in base64, for a web process in staging and production', () => {
    for (const deployment of ['staging', 'production']) {
      for (const key of [
        undefined,
        '',
        'short',
        Buffer.alloc(16, 1).toString('base64'),
        `${KEY.slice(0, -1)}A`,
      ]) {
        setEnv({
          NODE_ENV: 'production',
          TEMA_DEPLOYMENT: deployment,
          NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: key,
        });
        expect(() => env(), `${deployment} ${key}`).toThrow(/NEXT_SERVER_ACTIONS_ENCRYPTION_KEY/);
      }
      setEnv({ NODE_ENV: 'production', TEMA_DEPLOYMENT: deployment });
      expect(env().TEMA_DEPLOYMENT).toBe(deployment);
    }
  });

  it('is not needed by the worker, nor in development, test and demo', () => {
    setEnv({
      NODE_ENV: 'production',
      TEMA_DEPLOYMENT: 'production',
      NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: undefined,
    });
    expect(workerEnv().TEMA_DEPLOYMENT).toBe('production');
    for (const deployment of FICTIONAL_DATA_DEPLOYMENTS) {
      setEnv({
        NODE_ENV: 'production',
        TEMA_DEPLOYMENT: deployment,
        TEMA_DEMO: '1',
        NEXT_SERVER_ACTIONS_ENCRYPTION_KEY: undefined,
      });
      expect(env().TEMA_DEPLOYMENT).toBe(deployment);
    }
  });
});
