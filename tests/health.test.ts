import { existsSync, readdirSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import nextConfig from '../next.config';
import { GET } from '../src/app/api/health/route';
import { createDb, type Db, sql } from '../src/platform/db';
import {
  checkHealth,
  createHealthDb,
  HEALTH_STATEMENT_TIMEOUT_MS,
  HealthMonitor,
  type HealthResult,
  newestMigrationVersion,
  setHealthDbForTests,
} from '../src/platform/health';
import { logger } from '../src/platform/logger';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// GET /api/health (slice 1.1, first acceptance check): 200 when the database answers and the newest
// migration in db/migrations is applied, 503 otherwise; no sign-in, no body, no version string. The
// container run in CI (job compose-smoke) polls it; these tests run here against PostgreSQL 18.

const migrationFiles = readdirSync(path.resolve('db/migrations'));
const newest = newestMigrationVersion(migrationFiles) ?? '';

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t?.close();
});

describe('the expected schema version', () => {
  it('is the newest migration file, and every migration file follows the naming rule', () => {
    expect(newest).toMatch(/^\d{14}$/);
    const sqlFiles = migrationFiles.filter((f) => f.endsWith('.sql'));
    expect(sqlFiles.filter((f) => !/^\d{14}_[a-z0-9_]+\.sql$/.test(f))).toEqual([]);
    expect(newest).toBe(
      sqlFiles
        .map((f) => f.slice(0, 14))
        .sort()
        .at(-1),
    );
  });

  it('is what next.config.ts fixes into the build', () => {
    expect(nextConfig.env?.TEMA_SCHEMA_VERSION).toBe(newest);
  });

  it('is the newest version the migrated database records', async () => {
    const { rows } = await sql<{
      version: string;
    }>`select max(version) as version from public.schema_migrations`.execute(t.owner);
    expect(rows[0]?.version).toBe(newest);
  });
});

describe('checkHealth', () => {
  it('is ready when the newest migration is applied', async () => {
    expect(await checkHealth({ database: () => t.app, expectedVersion: newest })).toEqual({ ok: true });
  });

  it('is ready when the database is ahead of the build (migrations run before the new web process)', async () => {
    const older = newestMigrationVersion(migrationFiles.filter((f) => !f.startsWith(newest)));
    expect(older).toBeDefined();
    expect(await checkHealth({ database: () => t.app, expectedVersion: older })).toEqual({ ok: true });
  });

  it('is not ready when the build expects a migration the database has not applied', async () => {
    expect(await checkHealth({ database: () => t.app, expectedVersion: '29991231235959' })).toEqual({
      ok: false,
      problem: 'migration_not_applied',
    });
  });

  it('is not ready when the database predates the read grant on the version table', async () => {
    await sql`revoke select (version) on public.schema_migrations from tema_app`.execute(t.owner);
    try {
      expect(await checkHealth({ database: () => t.app, expectedVersion: newest })).toEqual({
        ok: false,
        problem: 'migration_not_applied',
      });
    } finally {
      await sql`grant select (version) on public.schema_migrations to tema_app`.execute(t.owner);
    }
  });

  it('is not ready without a well-formed expected version (fails closed)', async () => {
    for (const expectedVersion of [undefined, '', '2026121310000', '20261213100000; select 1', 'latest']) {
      expect(await checkHealth({ database: () => t.app, expectedVersion })).toEqual({
        ok: false,
        problem: 'build_version_missing',
      });
    }
  });

  it('is not ready when the environment does not validate', async () => {
    const database = (): Db => {
      throw new Error('Invalid environment: AUTH_SECRET: too short');
    };
    expect(await checkHealth({ database, expectedVersion: newest })).toEqual({
      ok: false,
      problem: 'configuration_invalid',
    });
  });

  it('is not ready when the database refuses the connection', async () => {
    const closed = await freePort();
    const database = createDb(`postgres://tema_app:x@127.0.0.1:${closed}/tema?sslmode=disable`, { max: 1 });
    try {
      expect(await checkHealth({ database: () => database, expectedVersion: newest })).toEqual({
        ok: false,
        problem: 'database_unreachable',
      });
    } finally {
      await database.destroy();
    }
  });

  it('is not ready, within its time limit, when the database accepts but never answers', async () => {
    const silent = await silentServer();
    const database = createDb(`postgres://tema_app:x@127.0.0.1:${silent.port}/tema?sslmode=disable`, {
      max: 1,
    });
    try {
      const started = Date.now();
      expect(
        await checkHealth({ database: () => database, expectedVersion: newest, timeoutMs: 300 }),
      ).toEqual({
        ok: false,
        problem: 'timeout',
      });
      expect(Date.now() - started).toBeLessThan(3000);
    } finally {
      await silent.close();
      await database.destroy().catch(() => undefined);
    }
  });
});

// Review of slice 1.1: the route is public, so probes must not starve the application. Before the fix
// they ran on the application pool, 12 probes during a lock on schema_migrations held all 10 of its
// connections, and each probe logged a warn line (docs/research/12-stage-1-spikes.md).
describe('the health pool and the monitor', () => {
  let health: Db;

  beforeAll(() => {
    health = createHealthDb(t.urls.app);
  });

  afterAll(async () => {
    await health?.destroy();
  });

  /** Sessions waiting for a lock on the version table (pg_locks is readable by every role). */
  async function waiters(): Promise<number> {
    const { rows } = await sql<{ n: number }>`
      select count(*)::int as n from pg_locks
       where not granted and relation = 'public.schema_migrations'::regclass`.execute(t.owner);
    return rows[0]?.n ?? -1;
  }

  it('has one connection, as tema_app, with the server cancelling statements after 2 s', async () => {
    const answers = await Promise.all(
      [1, 2, 3].map(() =>
        sql<{ pid: number; who: string; timeout: string }>`
          select pg_backend_pid() as pid, current_user as who, current_setting('statement_timeout') as timeout`.execute(
          health,
        ),
      ),
    );
    expect(new Set(answers.map((a) => a.rows[0]?.pid)).size).toBe(1);
    expect(answers[0]?.rows[0]).toMatchObject({
      who: 'tema_app',
      timeout: `${HEALTH_STATEMENT_TIMEOUT_MS / 1000}s`,
    });
  });

  it('holds at most one waiting connection during a lock, and the server frees it', async () => {
    let clock = 0;
    const monitor = new HealthMonitor({ now: () => clock });
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    try {
      await t.owner.transaction().execute(async (tx) => {
        await sql`lock table public.schema_migrations in access exclusive mode`.execute(tx);
        const results: HealthResult[] = [];
        for (let i = 0; i < 12; i++) {
          clock += 1100; // past the cache: every probe asks again
          results.push(
            await monitor.check({ database: () => health, expectedVersion: newest, timeoutMs: 200 }),
          );
          expect(await waiters()).toBeLessThanOrEqual(1);
        }
        expect(results.every((r) => !r.ok && r.problem === 'timeout')).toBe(true);
        // The application's own pool is not involved: it still answers.
        const { rows } = await sql<{ one: number }>`select 1 as one`.execute(t.app);
        expect(rows[0]?.one).toBe(1);
        // The server cancels the waiting health query after statement_timeout, lock still held.
        await new Promise((r) => setTimeout(r, HEALTH_STATEMENT_TIMEOUT_MS + 500));
        expect(await waiters()).toBe(0);
      });
      // Twelve probes with the same problem: one log line.
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
    clock += 1100;
    expect(await monitor.check({ database: () => health, expectedVersion: newest })).toEqual({ ok: true });
  }, 20_000);

  it('answers "timeout" at once while the last health query on that database is still running', async () => {
    await t.owner.transaction().execute(async (tx) => {
      await sql`lock table public.schema_migrations in access exclusive mode`.execute(tx);
      expect(await checkHealth({ database: () => health, expectedVersion: newest, timeoutMs: 200 })).toEqual({
        ok: false,
        problem: 'timeout',
      });
      const started = Date.now();
      expect(await checkHealth({ database: () => health, expectedVersion: newest, timeoutMs: 1500 })).toEqual(
        {
          ok: false,
          problem: 'timeout',
        },
      );
      expect(Date.now() - started).toBeLessThan(100);
    });
    // Once the lock is gone the first query finishes, and the next check runs normally.
    await new Promise((r) => setTimeout(r, 100));
    expect(await checkHealth({ database: () => health, expectedVersion: newest })).toEqual({ ok: true });
  });

  it('shares one answer among the probes of the same second, concurrent ones included', async () => {
    let clock = 10_000;
    const monitor = new HealthMonitor({ now: () => clock });
    const first = await Promise.all(
      [1, 2, 3, 4, 5].map(() => monitor.check({ database: () => t.app, expectedVersion: newest })),
    );
    expect(new Set(first).size).toBe(1);
    expect(first[0]).toEqual({ ok: true });
    await sql`revoke select (version) on public.schema_migrations from tema_app`.execute(t.owner);
    try {
      clock += 500;
      expect(await monitor.check({ database: () => t.app, expectedVersion: newest })).toEqual({ ok: true });
      clock += 600;
      expect(await monitor.check({ database: () => t.app, expectedVersion: newest })).toEqual({
        ok: false,
        problem: 'migration_not_applied',
      });
    } finally {
      await sql`grant select (version) on public.schema_migrations to tema_app`.execute(t.owner);
    }
    // Another expected version is another question: never answered from the cache.
    expect(await monitor.check({ database: () => t.app, expectedVersion: '29991231235959' })).toEqual({
      ok: false,
      problem: 'migration_not_applied',
    });
  });

  it('logs once per change of state: not ready, a new problem, ready again', async () => {
    let clock = 0;
    const monitor = new HealthMonitor({ now: () => clock });
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const info = vi.spyOn(logger, 'info').mockImplementation(() => undefined);
    const probe = async (expectedVersion: string | undefined) => {
      clock += 1100;
      return monitor.check({ database: () => t.app, expectedVersion });
    };
    try {
      for (let i = 0; i < 3; i++) await probe('29991231235959');
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0]?.[0]).toMatchObject({
        component: 'health',
        problem: 'migration_not_applied',
      });
      await probe(undefined);
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[1]?.[0]).toMatchObject({ problem: 'build_version_missing' });
      await probe(newest);
      await probe(newest);
      expect(info).toHaveBeenCalledTimes(1);
      expect(info.mock.calls[0]?.[1]).toBe('ready again');
      await probe('29991231235959');
      expect(warn).toHaveBeenCalledTimes(3);
    } finally {
      warn.mockRestore();
      info.mockRestore();
    }
  });

  it('reports an invalid environment without asking the database', async () => {
    const monitor = new HealthMonitor();
    const database = (): Db => {
      throw new Error('Invalid environment: AUTH_SECRET: too short');
    };
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    try {
      expect(await monitor.check({ database, expectedVersion: newest })).toEqual({
        ok: false,
        problem: 'configuration_invalid',
      });
    } finally {
      warn.mockRestore();
    }
  });
});

describe('the application role and the version table', () => {
  it('may read the version column and nothing else', async () => {
    const { rows } = await sql<{
      n: number;
    }>`select count(*)::int as n from public.schema_migrations`.execute(t.app);
    expect(rows[0]?.n).toBe(migrationFiles.filter((f) => f.endsWith('.sql')).length);
    await expect(
      sql`insert into public.schema_migrations (version) values ('29991231235959')`.execute(t.app),
    ).rejects.toThrow(/permission denied/);
    await expect(sql`delete from public.schema_migrations`.execute(t.app)).rejects.toThrow(
      /permission denied/,
    );
    await expect(sql`update public.schema_migrations set version = version`.execute(t.app)).rejects.toThrow(
      /permission denied/,
    );
  });
});

describe('GET /api/health', () => {
  async function get(expectedVersion: string | undefined): Promise<Response> {
    const previousDb = setHealthDbForTests(t.app);
    const previousVersion = process.env.TEMA_SCHEMA_VERSION;
    if (expectedVersion === undefined) delete process.env.TEMA_SCHEMA_VERSION;
    else process.env.TEMA_SCHEMA_VERSION = expectedVersion;
    try {
      return await GET();
    } finally {
      setHealthDbForTests(previousDb);
      if (previousVersion === undefined) delete process.env.TEMA_SCHEMA_VERSION;
      else process.env.TEMA_SCHEMA_VERSION = previousVersion;
    }
  }

  it('answers 200 with no body and no caching when ready', async () => {
    const res = await get(newest);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.text()).toBe('');
  });

  it('answers 503 with no body when not ready', async () => {
    for (const version of ['29991231235959', undefined]) {
      const res = await get(version);
      expect(res.status).toBe(503);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.text()).toBe('');
    }
  });

  it('needs no session: nothing in front of the route handler asks for one', () => {
    // Next.js runs a proxy (formerly middleware) file before every route. There is none today; if one
    // is added, it must let /api/health through without a session, and this test is to be replaced by
    // one that proves it.
    for (const dir of ['.', 'src']) {
      for (const name of ['proxy', 'middleware']) {
        for (const ext of ['ts', 'js', 'mjs', 'tsx']) {
          expect(existsSync(path.resolve(dir, `${name}.${ext}`)), `${dir}/${name}.${ext}`).toBe(false);
        }
      }
    }
  });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

/** A TCP server that accepts connections and never sends a byte. */
async function silentServer(): Promise<{ port: number; close(): Promise<void> }> {
  const sockets = new Set<Socket>();
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    port,
    close: () =>
      new Promise<void>((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}
