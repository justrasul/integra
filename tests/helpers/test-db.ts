import { randomBytes } from 'node:crypto';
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
    if (!v) throw new Error(`${name} is not set; copy .env.example to .env.local`);
    return v;
  };
  return {
    admin: need('DATABASE_ADMIN_URL'),
    roles: {
      owner: need('DATABASE_OWNER_URL'),
      app: need('DATABASE_APP_URL'),
      auth: need('DATABASE_AUTH_URL'),
      auditor: need('DATABASE_AUDITOR_URL'),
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
  close(): Promise<void>;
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
  };
  const app = createDb(urls.app, { max: 4 });
  const owner = createDb(urls.owner, { max: 2 });
  const auditor = createDb(urls.auditor, { max: 2 });
  const auth = createDb(urls.auth, { max: 2 });
  return {
    name,
    urls,
    app,
    owner,
    auditor,
    auth,
    async close() {
      await Promise.all([app.destroy(), owner.destroy(), auditor.destroy(), auth.destroy()]);
      await dropDatabase(admin, name);
    },
  };
}
