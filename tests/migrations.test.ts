import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Migrations are forward-only (skill db-migrations, docs/OPERATIONS.md "Rollback"). dbmate rolls back
// one migration at a time, the newest; its down section must fail, so that `dbmate rollback` cannot
// report success while the schema stays in place and schema_migrations drifts from it (review
// finding data-ops-12). Applied migrations are never edited, so the rule binds every migration from
// the first one written under it onwards.

const dir = path.resolve('db/migrations');
const FIRST_RAISING = '20261212150000';
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort();

function downSection(file: string): string {
  const text = readFileSync(path.join(dir, file), 'utf8');
  const i = text.indexOf('-- migrate:down');
  return i === -1 ? '' : text.slice(i);
}

describe('down sections', () => {
  it('fail on purpose in the newest migration and in every migration since the rule', () => {
    const newest = files.at(-1) ?? '';
    const bound = files.filter((f) => f >= FIRST_RAISING || f === newest);
    expect(bound.length).toBeGreaterThan(0);
    for (const file of bound) {
      expect(downSection(file), file).toMatch(/RAISE EXCEPTION 'forward-only migration/);
    }
  });
});

describe('dbmate rollback', () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  });

  afterAll(async () => {
    await t?.close();
  });

  it('exits non-zero and leaves schema_migrations and the schema unchanged', async () => {
    const versions = async () =>
      (
        await sql<{ version: string }>`select version from public.schema_migrations order by version`.execute(
          t.owner,
        )
      ).rows.map((r) => r.version);
    const before = await versions();
    expect(before.at(-1)).toBe((files.at(-1) ?? '').split('_')[0]);

    const r = spawnSync(
      path.resolve('node_modules/.bin/dbmate'),
      ['--url', t.urls.owner, '--migrations-dir', 'db/migrations', '--no-dump-schema', 'rollback'],
      { encoding: 'utf8', timeout: 60_000 },
    );
    expect(r.status, `${r.stdout}\n${r.stderr}`).not.toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/forward-only migration/);
    expect(await versions()).toEqual(before);
  });
});
