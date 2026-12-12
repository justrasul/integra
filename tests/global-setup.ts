import { createDatabase, dropDatabase, ensureRoles, migrate, withDatabase } from '../src/platform/dbadmin';
import { loadDotEnv } from '../src/platform/env';
import { TEMPLATE_DB, testUrls } from './helpers/test-db';

// Builds a migrated template database once per test run. Each test file clones it (fast).
export default async function setup(): Promise<() => Promise<void>> {
  loadDotEnv();
  const urls = testUrls();
  await ensureRoles(urls.admin, urls.roles);
  await dropDatabase(urls.admin, TEMPLATE_DB);
  await createDatabase(urls.admin, TEMPLATE_DB);
  migrate(withDatabase(urls.roles.owner, TEMPLATE_DB));
  return async () => {
    await dropDatabase(urls.admin, TEMPLATE_DB);
  };
}
