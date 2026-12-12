import { randomBytes } from 'node:crypto';
import type { TestProject } from 'vitest/node';
import { createDatabase, dropDatabase, ensureRoles, migrate, withDatabase } from '../src/platform/dbadmin';
import { loadDotEnv } from '../src/platform/env';
import { testUrls } from './helpers/test-db';

declare module 'vitest' {
  export interface ProvidedContext {
    templateDb: string;
  }
}

// Builds a migrated template database once per test run. Each test file clones it (fast).
// The template name is unique per run so that concurrent runs on one cluster do not collide.
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  loadDotEnv();
  const urls = testUrls();
  const template = `tema_tpl_${process.pid}_${randomBytes(3).toString('hex')}`;
  await ensureRoles(urls.admin, urls.roles);
  await createDatabase(urls.admin, template);
  try {
    migrate(withDatabase(urls.roles.owner, template));
  } catch (error) {
    await dropDatabase(urls.admin, template);
    throw error;
  }
  project.provide('templateDb', template);
  return async () => {
    await dropDatabase(urls.admin, template);
  };
}
