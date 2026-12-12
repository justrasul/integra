import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// docs/DATA_MODEL.md §7 describes the physical schema (Stage 0 definition of done, item 5; review
// finding data-ops-05). It must name every table the migrations create, so the document cannot fall
// behind the schema again unnoticed, and its statement about row-level security must hold.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t?.close();
});

async function tables(): Promise<Array<{ name: string; rls: boolean; forced: boolean }>> {
  const { rows } = await sql<{ name: string; rls: boolean; forced: boolean }>`
    select n.nspname || '.' || c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('r', 'p') and n.nspname in ('tema', 'audit')
     order by 1`.execute(t.owner);
  return rows;
}

describe('docs/DATA_MODEL.md physical schema', () => {
  const doc = readFileSync(path.resolve('docs/DATA_MODEL.md'), 'utf8');
  const physical = doc.slice(doc.indexOf('## 7. Physical schema'));

  it('has a physical schema section', () => {
    expect(doc).toContain('## 7. Physical schema');
  });

  it('names every table in the tema and audit schemas', async () => {
    const names = (await tables()).map((r) => r.name);
    expect(names.length).toBeGreaterThan(20);
    expect(names.filter((name) => !physical.includes(`\`${name}\``))).toEqual([]);
  });

  it('is right that row-level security is enabled, and not forced, on every one of them', async () => {
    const rows = await tables();
    expect(rows.filter((r) => !r.rls).map((r) => r.name)).toEqual([]);
    expect(rows.filter((r) => r.forced).map((r) => r.name)).toEqual([]);
    expect(physical).toContain('Row-level security is enabled, not forced');
  });
});
