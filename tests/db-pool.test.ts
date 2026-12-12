import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db, sql } from '../src/platform/db';
import { withDatabase } from '../src/platform/dbadmin';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';

// A pooled connection that the server ends while it sits idle (restart, failover, idle kill) must not
// take the process down: the pool logs the 'error' event and reconnects (review finding security-06).
// Without a listener Node throws the event as an uncaught exception and Vitest fails the run.

let t: TestDatabase;
let db: Db;

beforeAll(async () => {
  t = await createTestDatabase();
  db = createDb(t.urls.app, { max: 1 });
});

afterAll(async () => {
  await db?.destroy();
  await t?.close();
});

describe('database pools', () => {
  it('survive an idle connection being terminated and reconnect on the next query', async () => {
    const first = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(db);
    const pid = first.rows[0]?.pid;
    expect(pid).toBeTypeOf('number');

    const admin = new pg.Client({ connectionString: withDatabase(testUrls().admin, t.name) });
    admin.on('error', () => undefined);
    await admin.connect();
    try {
      await admin.query('select pg_terminate_backend($1)', [pid]);
    } finally {
      await admin.end();
    }
    // Give the idle client time to see the connection end and emit 'error'.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const again = await sql<{ pid: number }>`select pg_backend_pid() as pid`.execute(db);
    expect(again.rows[0]?.pid).not.toBe(pid);
  });
});
