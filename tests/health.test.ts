import { existsSync, readdirSync } from 'node:fs';
import { createServer, type Server, type Socket } from 'node:net';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import nextConfig from '../next.config';
import { GET } from '../src/app/api/health/route';
import { createDb, type Db, setDbForTests, sql } from '../src/platform/db';
import { checkHealth, newestMigrationVersion } from '../src/platform/health';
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
    const previousDb = setDbForTests(t.app);
    const previousVersion = process.env.TEMA_SCHEMA_VERSION;
    if (expectedVersion === undefined) delete process.env.TEMA_SCHEMA_VERSION;
    else process.env.TEMA_SCHEMA_VERSION = expectedVersion;
    try {
      return await GET();
    } finally {
      setDbForTests(previousDb);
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
