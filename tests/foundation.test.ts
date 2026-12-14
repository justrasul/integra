import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql, withActor } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Smoke tests of the foundation migration: company isolation through row-level security,
// insert-only audit log and the hash formula. Module test suites go deeper.

let t: TestDatabase;
const ids: Record<string, string> = {};

beforeAll(async () => {
  t = await createTestDatabase();
  const o = t.owner;
  const root = await o
    .insertInto('tema.companies')
    .values({ code: 'holding', name_i18n: { en: 'Holding' }, parent_id: null })
    .returning('id')
    .executeTakeFirstOrThrow();
  const a = await o
    .insertInto('tema.companies')
    .values({ code: 'co-a', name_i18n: { en: 'Company A' }, parent_id: root.id })
    .returning('id')
    .executeTakeFirstOrThrow();
  const b = await o
    .insertInto('tema.companies')
    .values({ code: 'co-b', name_i18n: { en: 'Company B' }, parent_id: root.id })
    .returning('id')
    .executeTakeFirstOrThrow();
  const ua = await o
    .insertInto('tema.users')
    .values({
      display_name: 'Curator A',
      email: 'a@example.test',
      image: null,
      sso_subject: null,
      sponsor_id: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  const ub = await o
    .insertInto('tema.users')
    .values({
      display_name: 'Curator B',
      email: 'b@example.test',
      image: null,
      sso_subject: null,
      sponsor_id: null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  for (const [user, company] of [
    [ua.id, a.id],
    [ub.id, b.id],
  ] as const) {
    await o
      .insertInto('tema.memberships')
      .values({
        user_id: user,
        role_code: 'curator',
        company_id: company,
        business_line_id: null,
        department_id: null,
        valid_to: null,
        granted_by: null,
      })
      .execute();
  }
  await o
    .insertInto('tema.departments')
    .values({ company_id: b.id, code: 'legal', name_i18n: { en: 'Legal' }, head_user_id: null })
    .execute();
  Object.assign(ids, { root: root.id, a: a.id, b: b.id, ua: ua.id, ub: ub.id });
});

afterAll(async () => {
  await t?.close();
});

describe('row-level security', () => {
  it('a curator of company A cannot see company B or its departments', async () => {
    const seen = await withActor(t.app, { userId: ids.ua as string }, async (tx) => ({
      companies: await tx.selectFrom('tema.companies').select('code').execute(),
      departments: await tx.selectFrom('tema.departments').select('code').execute(),
    }));
    expect(seen.companies.map((c) => c.code)).toEqual(['co-a']);
    expect(seen.departments).toEqual([]);
  });

  it('without an actor nothing is visible', async () => {
    const rows = await t.app.selectFrom('tema.companies').select('id').execute();
    expect(rows).toEqual([]);
  });

  it('the application role cannot read authentication secrets', async () => {
    await expect(sql`select * from tema.auth_accounts`.execute(t.app)).rejects.toThrow(/permission denied/);
  });
});

describe('audit log', () => {
  it('appends a chained entry whose hash can be recomputed, and refuses edits', async () => {
    // As the owner (the seed's role): the application role without an actor may append only its
    // registered audit-job actions (migration 20261213150000, DL-F05). The hash formula is the same.
    const body = JSON.stringify({ action: 'test.smoke', actor_role: 'system', company_id: ids.a, v: 1 });
    const r = await sql<{
      entry_id: string;
      seq: string;
      hash: string;
    }>`select * from audit.append(${body})`.execute(t.owner);
    expect(r.rows[0]?.seq).toBe('1');
    const row = await t.auditor.selectFrom('audit.entries').selectAll().executeTakeFirstOrThrow();
    const expected = createHash('sha256')
      .update(`${row.prev_hash}|${row.seq}|${row.at_text}|${row.body}`)
      .digest('hex');
    expect(row.hash).toBe(expected);
    await expect(sql`update audit.entries set action = 'x.y'`.execute(t.owner)).rejects.toThrow(
      /insert-only/,
    );
    await expect(
      sql`insert into audit.entries (company_id) values (${ids.a})`.execute(t.app),
    ).rejects.toThrow();
  });
});
