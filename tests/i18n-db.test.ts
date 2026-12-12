import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_LOCALE, DEFAULT_TIME_ZONE, listLocales } from '../src/modules/i18n';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The registry and the database must agree: every locale can be stored in users.locale, and the
// column defaults are the module's defaults.

let db: TestDatabase;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db.close();
});

describe('users.locale and users.time_zone', () => {
  it('default to the i18n defaults', async () => {
    const { rows } = await sql<{ column_name: string; column_default: string }>`
      select column_name, column_default from information_schema.columns
      where table_schema = 'tema' and table_name = 'users' and column_name in ('locale', 'time_zone')
    `.execute(db.owner);
    const defaults = Object.fromEntries(rows.map((r) => [r.column_name, r.column_default]));
    expect(defaults.locale).toBe(`'${DEFAULT_LOCALE}'::text`);
    expect(defaults.time_zone).toBe(`'${DEFAULT_TIME_ZONE}'::text`);
  });

  it('accept every registry locale, including pseudo-locales, under the CHECK constraint', async () => {
    const { rows } = await sql<{ def: string }>`
      select pg_get_constraintdef(c.oid) as def
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
      where n.nspname = 'tema' and t.relname = 'users' and c.contype = 'c'
        and pg_get_constraintdef(c.oid) like '%locale%'
    `.execute(db.owner);
    const pattern = /'(\^[^']+\$)'/.exec(rows[0]?.def ?? '')?.[1];
    expect(pattern, rows[0]?.def).toBeDefined();
    for (const { tag } of listLocales()) {
      const { rows: match } = await sql<{
        ok: boolean;
      }>`select ${tag}::text ~ ${pattern}::text as ok`.execute(db.owner);
      expect(match[0]?.ok, tag).toBe(true);
    }
  });

  it('knows the default time zone in PostgreSQL too', async () => {
    const { rows } = await sql<{ n: string }>`
      select count(*)::text as n from pg_timezone_names where name = ${DEFAULT_TIME_ZONE}
    `.execute(db.owner);
    expect(rows[0]?.n).toBe('1');
  });
});
