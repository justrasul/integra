import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadActor } from '../src/modules/access/actor';
import { endMembership, grantMembership } from '../src/modules/access/memberships';
import { ACCESS_DEFAULTS } from '../src/modules/access/settings';
import type { Actor } from '../src/modules/access/types';
import { dictionaries } from '../src/modules/config';
import { sql, withActor } from '../src/platform/db';
import { withDatabase } from '../src/platform/dbadmin';
import { DomainError } from '../src/platform/errors';
import { addCompany, addPerson } from './config-fixtures';
import { createTestDatabase, type TestDatabase, testUrls } from './helpers/test-db';

// Database guards of 20261212180000_data_guards.sql (review findings data-ops-08, -09, -10, -14,
// -15): what the application role may not do even when the application code is wrong.

let t: TestDatabase;
let holding = '';
let companyA = '';
let officeId = '';
let office: Actor;
let execId = '';
let authorId = '';

async function asAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: withDatabase(testUrls().admin, t.name) });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  companyA = await addCompany(t, 'company-a', holding);
  officeId = await addPerson(t, 'office-a', [{ role: 'protocol_office', companyId: companyA }]);
  execId = await addPerson(t, 'exec-a', [{ role: 'top_executive', companyId: companyA }]);
  authorId = await addPerson(t, 'author-a', [{ role: 'author', companyId: companyA }], {
    secondFactor: false,
  });
  const loaded = await loadActor(t.app, officeId, 'req-guards');
  if (!loaded) throw new Error('actor not loaded');
  office = loaded;
});

afterAll(async () => {
  await t?.close();
});

describe('memberships (data-ops-08)', () => {
  it('refuses a second open membership with the same role and scope, and ending one ends the role', async () => {
    const personId = await addPerson(t, 'twice', []);
    const first = await grantMembership(t.app, office, {
      userId: personId,
      role: 'curator',
      companyId: companyA,
    });
    const second = await grantMembership(t.app, office, {
      userId: personId,
      role: 'curator',
      companyId: companyA,
    }).catch((e: unknown) => e);
    expect(second).toBeInstanceOf(DomainError);
    expect(second).toMatchObject({ code: 'errors.access.membership_exists', values: { field: 'role' } });
    // The owner role, too, is refused by the database.
    await expect(
      t.owner
        .insertInto('tema.memberships')
        .values({
          user_id: personId,
          role_code: 'curator',
          company_id: companyA,
          business_line_id: null,
          department_id: null,
          valid_to: null,
          granted_by: null,
        })
        .execute(),
    ).rejects.toMatchObject({ code: '23505', constraint: 'memberships_one_open' });

    await endMembership(t.app, office, first.id);
    const open = await t.owner
      .selectFrom('tema.memberships')
      .select('id')
      .where('user_id', '=', personId)
      .where('valid_to', 'is', null)
      .execute();
    expect(open).toEqual([]);
    // A new term after the old one ended is a new membership.
    await expect(
      grantMembership(t.app, office, { userId: personId, role: 'curator', companyId: companyA }),
    ).resolves.toMatchObject({ id: expect.any(String) });
  });
});

describe('history rows (data-ops-09)', () => {
  it('lets the database set the time of revisions, versions and approvals', async () => {
    const dept = await dictionaries.create(t.app, office, 'department', {
      companyId: companyA,
      code: 'treasury',
      name: { en: 'Treasury' },
    });
    await expect(
      withActor(t.app, { userId: officeId }, (tx) =>
        sql`insert into tema.dictionary_revisions (kind, entity_id, company_id, revision, data, changed_by, changed_at)
            select 'department', t.id, t.company_id, t.revision, to_jsonb(t), ${officeId}::uuid, '2020-01-01'
              from tema.departments t where t.id = ${dept.id}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });

    const version = await withActor(t.app, { userId: officeId }, (tx) =>
      tx
        .insertInto('tema.config_versions')
        .values({
          kind: 'settings',
          company_id: companyA,
          version: 1,
          content: JSON.stringify({}),
          note: null,
          created_by: officeId,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    await expect(
      withActor(t.app, { userId: officeId }, (tx) =>
        sql`insert into tema.config_versions (kind, company_id, version, content, created_by, created_at)
            values ('settings', ${companyA}::uuid, 2, '{}', ${officeId}::uuid, '2020-01-01')`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      withActor(t.app, { userId: execId }, (tx) =>
        sql`insert into tema.config_approvals (config_version_id, approved_by, approved_at)
            values (${version.id}::uuid, ${execId}::uuid, '2020-01-01')`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('accepts a revision only as the current state of an existing row', async () => {
    const dept = await dictionaries.create(t.app, office, 'department', {
      companyId: companyA,
      code: 'legal',
      name: { en: 'Legal' },
    });
    const insert = (entity: string, revision: number, data: string) =>
      withActor(t.app, { userId: officeId }, (tx) =>
        sql`insert into tema.dictionary_revisions (kind, entity_id, company_id, revision, data, changed_by)
            values ('department', ${entity}::uuid, ${companyA}::uuid, ${revision}, ${data}::jsonb, ${officeId}::uuid)`.execute(
          tx,
        ),
      );
    // A future revision with forged wording.
    await expect(insert(dept.id, 2, JSON.stringify({ name_i18n: { en: 'FORGED' } }))).rejects.toMatchObject({
      code: '23514',
    });
    // The current revision number, but not the row's data.
    await expect(insert(dept.id, 1, JSON.stringify({ name_i18n: { en: 'FORGED' } }))).rejects.toMatchObject({
      code: '23514',
    });
    // A row that does not exist.
    await expect(
      insert('01937c00-0000-7000-8000-0000000000ff', 1, JSON.stringify({ name_i18n: { en: 'Ghost' } })),
    ).rejects.toMatchObject({ code: '23503' });
    // The normal path still works: an update writes its revision.
    const renamed = await dictionaries.update(
      t.app,
      office,
      'department',
      dept.id,
      { name: { en: 'Law' } },
      1,
    );
    expect(renamed.revision).toBe(2);
    const stored = await t.owner
      .selectFrom('tema.dictionary_revisions')
      .select(['revision', 'changed_by'])
      .where('entity_id', '=', dept.id)
      .orderBy('revision')
      .execute();
    expect(stored).toEqual([
      { revision: 1, changed_by: officeId },
      { revision: 2, changed_by: officeId },
    ]);
  });
});

describe('consents (data-ops-10)', () => {
  // Slice 1.2 (migration 20261214100000) lets the person withdraw through the application role; the
  // database still writes every time itself, so nothing can be back-dated or re-opened. The full rules
  // are in tests/consent-v3.test.ts.
  it('cannot be back-dated, withdrawn by someone else or re-opened', async () => {
    const consent = await t.owner
      .insertInto('tema.consents')
      .values({
        user_id: authorId,
        purpose: 'personal_data',
        granted: true,
        text_version: ACCESS_DEFAULTS.consentTextVersion,
        locale: 'en',
        channel: 'web',
        given_at: '1999-01-01T00:00:00Z',
        withdrawn_at: null,
      })
      .returning(['id', 'given_at'])
      .executeTakeFirstOrThrow();
    // given_at is the database's time, whatever the insert said.
    expect(consent.given_at.getTime()).toBeGreaterThan(Date.parse('2026-01-01'));
    await expect(
      withActor(t.app, { userId: authorId }, (tx) =>
        sql`insert into tema.consents (user_id, purpose, granted, text_version, locale, channel, given_at)
            values (${authorId}::uuid, 'ai_processing', true, ${ACCESS_DEFAULTS.consentTextVersion}, 'en', 'web',
                    '1999-01-01')`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // Without an actor (even as the owner) a withdrawal is refused; a back-dated one cannot be written.
    await expect(
      sql`update tema.consents set withdrawn_at = given_at - interval '1 day' where id = ${consent.id}::uuid`.execute(
        t.owner,
      ),
    ).rejects.toMatchObject({ code: 'TC005' });
    // The person withdraws with a back-dated value: the database writes its own time instead.
    const withdrawnAt = await withActor(t.app, { userId: authorId }, async (tx) => {
      await sql`update tema.consents set withdrawn_at = '1999-01-01' where id = ${consent.id}::uuid`.execute(
        tx,
      );
      const { rows } = await sql<{ now: Date }>`select now() as now`.execute(tx);
      return rows[0]?.now;
    });
    const row = await t.owner
      .selectFrom('tema.consents')
      .select('withdrawn_at')
      .where('id', '=', consent.id)
      .executeTakeFirstOrThrow();
    expect(row.withdrawn_at?.getTime()).toBe(withdrawnAt?.getTime());
    // Re-opening is refused.
    await expect(
      withActor(t.app, { userId: authorId }, (tx) =>
        sql`update tema.consents set withdrawn_at = null where id = ${consent.id}::uuid`.execute(tx),
      ),
    ).rejects.toMatchObject({ code: 'TC004' });
  });
});

describe('insert-only business tables (data-ops-15)', () => {
  const tables = [
    'tema.dictionary_revisions',
    'tema.config_versions',
    'tema.config_approvals',
    'tema.access_code_redemptions',
  ];

  it('refuse TRUNCATE by the owner', async () => {
    for (const table of tables) {
      await expect(sql`truncate ${sql.table(table)} cascade`.execute(t.owner), table).rejects.toThrow(
        /insert-only/,
      );
    }
  });

  it('keep their guards on under session_replication_role = replica', async () => {
    const modes = await sql<{ table: string; trigger: string; mode: string }>`
      select c.relnamespace::regnamespace::text || '.' || c.relname as table, g.tgname as trigger,
             g.tgenabled::text as mode
        from pg_trigger g join pg_class c on c.oid = g.tgrelid
       where not g.tgisinternal
         and c.oid = any (array[${sql.join(tables.map((x) => sql`${x}::regclass`))}])
         and g.tgfoid = 'tema.reject_change'::regproc`.execute(t.owner);
    expect(new Set(modes.rows.map((r) => r.table))).toEqual(new Set(tables));
    expect(modes.rows.filter((r) => r.mode !== 'A')).toEqual([]);
    expect(modes.rows).toHaveLength(tables.length * 2);
    // Rows exist in these two by now: a replica-mode DELETE is still refused.
    await asAdmin(async (c) => {
      for (const table of ['tema.dictionary_revisions', 'tema.config_versions']) {
        await c.query('begin');
        try {
          await c.query('set local session_replication_role = replica');
          await expect(c.query(`delete from ${table}`), table).rejects.toThrow(/insert-only/);
        } finally {
          await c.query('rollback');
        }
      }
    });
  });
});

describe('users read policy (data-ops-14)', () => {
  it('computes the staff scope once per statement, not once per row', async () => {
    const plan = await withActor(t.app, { userId: officeId }, (tx) =>
      sql<{ 'QUERY PLAN': string }>`explain (costs off) select count(*) from tema.users`.execute(tx),
    );
    const text = plan.rows.map((r) => r['QUERY PLAN']).join('\n');
    expect(text).not.toMatch(/user_visible|user_in_actor_role_scope/);
    expect(text).toMatch(/InitPlan/);
    // Same rule as before: the office sees the people of its company, an author only themself.
    const seen = await withActor(t.app, { userId: officeId }, (tx) =>
      tx.selectFrom('tema.users').select('id').execute(),
    );
    const inCompany = await t.owner
      .selectFrom('tema.memberships')
      .select('user_id')
      .distinct()
      .where('company_id', '=', companyA)
      .execute();
    expect(seen.map((r) => r.id).sort()).toEqual(inCompany.map((r) => r.user_id).sort());
    expect(seen.map((r) => r.id)).toEqual(expect.arrayContaining([officeId, execId, authorId]));
    const self = await withActor(t.app, { userId: authorId }, (tx) =>
      tx.selectFrom('tema.users').select('id').execute(),
    );
    expect(self.map((r) => r.id)).toEqual([authorId]);
  });
});
