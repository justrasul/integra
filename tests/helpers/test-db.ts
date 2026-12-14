import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import pg from 'pg';
import { inject } from 'vitest';
import { createDb, type Db } from '../../src/platform/db';
import { createDatabase, dropDatabase, type RoleUrls, withDatabase } from '../../src/platform/dbadmin';
import { loadDotEnv } from '../../src/platform/env';

/** The migrated template database of the current test run (see tests/global-setup.ts). */
export function templateDb(): string {
  return inject('templateDb');
}

export function testUrls(): { admin: string; roles: RoleUrls } {
  loadDotEnv();
  const need = (name: string): string => {
    const v = process.env[name];
    if (!v)
      throw new Error(
        `${name} is not set; create .env.local with \`install -m 600 .env.example .env.local\``,
      );
    return v;
  };
  return {
    admin: need('DATABASE_ADMIN_URL'),
    roles: {
      owner: need('DATABASE_OWNER_URL'),
      app: need('DATABASE_APP_URL'),
      auth: need('DATABASE_AUTH_URL'),
      auditor: need('DATABASE_AUDITOR_URL'),
      worker: need('DATABASE_WORKER_URL'),
      queue: need('DATABASE_QUEUE_URL'),
    },
  };
}

export interface TestDatabase {
  name: string;
  urls: RoleUrls;
  /** Application role: row-level security applies. */
  app: Db;
  /** Owner role: bypasses row-level security; use only to arrange fixtures. */
  owner: Db;
  /** Read-only auditor role. */
  auditor: Db;
  /** Authentication role. */
  auth: Db;
  /** Worker role (pipeline handlers): sees rows only through policies written TO tema_worker. */
  worker: Db;
  /** Queue role (pg-boss and the outbox dispatcher): reads and marks the outbox, nothing else. */
  queue: Db;
  close(): Promise<void>;
}

/**
 * Waits until no other session is connected to the database `name`, or `timeoutMs` has passed.
 *
 * pg's Pool.end() resolves once it has asked its idle clients to end, not once their connections
 * have closed. `drop database … with (force)` straight after it can terminate a backend that is
 * still closing; the client then receives FATAL 57P01, the pool forwards it as an "error" event
 * nobody listens to any more, and Vitest fails the run with an unhandled error although every test
 * passed (adversarial review, F5: about one run in six, from tests/worker.test.ts).
 */
async function waitUntilDisconnected(adminUrl: string, name: string, timeoutMs = 5_000): Promise<void> {
  const client = new pg.Client({ connectionString: adminUrl });
  client.on('error', () => undefined);
  await client.connect();
  try {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const r = await client.query<{ n: number }>(
        'select count(*)::int as n from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()',
        [name],
      );
      if ((r.rows[0]?.n ?? 0) === 0 || Date.now() >= deadline) return;
      await sleep(20);
    }
  } finally {
    await client.end();
  }
}

/** A fresh, migrated database cloned from the template. Call close() in afterAll. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const { admin, roles } = testUrls();
  const name = `tema_test_${randomBytes(6).toString('hex')}`;
  await createDatabase(admin, name, { template: templateDb() });
  const urls: RoleUrls = {
    owner: withDatabase(roles.owner, name),
    app: withDatabase(roles.app, name),
    auth: withDatabase(roles.auth, name),
    auditor: withDatabase(roles.auditor, name),
    worker: withDatabase(roles.worker, name),
    queue: withDatabase(roles.queue, name),
  };
  const app = createDb(urls.app, { max: 4 });
  const owner = createDb(urls.owner, { max: 2 });
  const auditor = createDb(urls.auditor, { max: 2 });
  const auth = createDb(urls.auth, { max: 2 });
  const worker = createDb(urls.worker, { max: 2 });
  const queue = createDb(urls.queue, { max: 2 });
  return {
    name,
    urls,
    app,
    owner,
    auditor,
    auth,
    worker,
    queue,
    async close() {
      await Promise.all([
        app.destroy(),
        owner.destroy(),
        auditor.destroy(),
        auth.destroy(),
        worker.destroy(),
        queue.destroy(),
      ]);
      // Let the closing connections (these pools', and any a test opened itself) go first; a session
      // still connected after the wait is ended by the forced drop, as before.
      await waitUntilDisconnected(admin, name);
      await dropDatabase(admin, name);
    },
  };
}
