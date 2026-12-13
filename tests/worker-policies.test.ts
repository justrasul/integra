import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The worker role tema_worker (docs/plans/stage-1.md §E.1; DB, runs here). Connects as tema_worker and
// checks every grant of slice 1.1, and the refusals: the role sees reference data and may enqueue jobs
// and append system audit entries, nothing else. Later slices add their lines to EXPECTED_* in the
// migration that grants them. All data is fictional.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.close();
});

/** Table-level privileges of tema_worker in every schema but the catalogs. */
const EXPECTED_TABLE_PRIVILEGES = [
  'tema.business_lines SELECT',
  'tema.companies SELECT',
  'tema.departments SELECT',
  'tema.stages SELECT',
];
/** Column-level privileges where there is no table-level one. */
const EXPECTED_COLUMN_PRIVILEGES = [
  'tema.job_outbox.payload INSERT',
  'tema.job_outbox.queue INSERT',
  'tema.job_outbox.singleton_key INSERT',
  'tema.job_outbox.start_after INSERT',
];
/** Callable functions in tema and audit (trigger functions cannot be called and are left out). */
const EXPECTED_FUNCTIONS = [
  'audit.append',
  'tema.actor_id',
  'tema.ai_switches',
  'tema.ai_task_codes',
  'tema.effective_settings',
  'tema.holding_id',
  'tema.is_i18n_name',
  'tema.job_payload_valid',
  'tema.setting',
  'tema.setting_keys',
];

describe('tema_worker', () => {
  it('is the session user of the worker handle, a login role with no power and no membership', async () => {
    const { rows } = await sql<{ session: string; current: string }>`
      select session_user::text as session, current_user::text as current`.execute(t.worker);
    expect(rows[0]).toEqual({ session: 'tema_worker', current: 'tema_worker' });
    const role = await sql<Record<string, boolean | number>>`
      select rolcanlogin, rolsuper, rolinherit, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication,
             (select count(*)::int from pg_auth_members m where m.member = r.oid) as member_of,
             (select count(*)::int from pg_auth_members m where m.roleid = r.oid) as members
        from pg_roles r where rolname = 'tema_worker'`.execute(t.owner);
    expect(role.rows[0]).toEqual({
      rolcanlogin: true,
      rolsuper: false,
      rolinherit: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      member_of: 0,
      members: 0,
    });
  });

  it('has exactly the table, column and function privileges of slice 1.1', async () => {
    const tables = await sql<{ p: string }>`
      select c.oid::regclass::text || ' ' || p.privilege_type as p
        from pg_class c join pg_namespace n on n.oid = c.relnamespace,
             lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) p
       where n.nspname not in ('pg_catalog', 'information_schema') and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
         and p.grantee = 'tema_worker'::regrole
       order by 1`.execute(t.owner);
    expect(tables.rows.map((r) => r.p)).toEqual(EXPECTED_TABLE_PRIVILEGES);

    const columns = await sql<{ p: string }>`
      select c.oid::regclass::text || '.' || a.attname || ' ' || p.privilege_type as p
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace,
             lateral aclexplode(a.attacl) p
       where n.nspname not in ('pg_catalog', 'information_schema') and a.attacl is not null
         and p.grantee = 'tema_worker'::regrole
       order by 1`.execute(t.owner);
    expect(columns.rows.map((r) => r.p)).toEqual(EXPECTED_COLUMN_PRIVILEGES);

    const functions = await sql<{ f: string }>`
      select distinct n.nspname || '.' || p.proname as f
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('tema', 'audit') and p.prorettype <> 'trigger'::regtype
         and has_function_privilege('tema_worker', p.oid, 'EXECUTE')
       order by 1`.execute(t.owner);
    expect(functions.rows.map((r) => r.f)).toEqual(EXPECTED_FUNCTIONS);
  });

  it('may use schemas tema and audit, may create nothing, and has no access to pgboss', async () => {
    const { rows } = await sql<{ nspname: string; usage: boolean; create: boolean }>`
      select nspname, has_schema_privilege('tema_worker', oid, 'USAGE') as usage,
             has_schema_privilege('tema_worker', oid, 'CREATE') as create
        from pg_namespace where nspname in ('tema', 'audit', 'pgboss', 'public') order by nspname`.execute(
      t.owner,
    );
    expect(rows).toEqual([
      { nspname: 'audit', usage: true, create: false },
      { nspname: 'pgboss', usage: false, create: false },
      { nspname: 'public', usage: true, create: false },
      { nspname: 'tema', usage: true, create: false },
    ]);
    const db = await sql<{ create: boolean; temp: boolean }>`
      select has_database_privilege('tema_worker', current_database(), 'CREATE') as create,
             has_database_privilege('tema_worker', current_database(), 'TEMP') as temp`.execute(t.owner);
    expect(db.rows[0]?.create).toBe(false);
    await expect(sql`select 1 from pgboss.job`.execute(t.worker)).rejects.toMatchObject({ code: '42501' });
  });

  it('reads every row of the reference data, through policies written to it', async () => {
    const company = await sql<{ id: string }>`
      insert into tema.companies (code, name_i18n) values ('worker-ref', '{"en":"Fictional Holding"}')
      returning id`.execute(t.owner);
    const { rows } = await sql<{ code: string }>`select code from tema.companies`.execute(t.worker);
    expect(rows.map((r) => r.code)).toContain('worker-ref');
    for (const table of ['business_lines', 'departments', 'stages']) {
      await expect(
        sql`select count(*) from ${sql.table(`tema.${table}`)}`.execute(t.worker),
        table,
      ).resolves.toBeDefined();
    }
    const policies = await sql<{ p: string }>`
      select tablename || ' ' || policyname || ' ' || cmd as p from pg_policies
       where 'tema_worker' = any(roles) order by 1`.execute(t.owner);
    expect(policies.rows.map((r) => r.p)).toEqual([
      'business_lines business_lines_worker_read SELECT',
      'companies companies_worker_read SELECT',
      'departments departments_worker_read SELECT',
      'job_outbox job_outbox_worker_insert INSERT',
      'stages stages_worker_read SELECT',
    ]);
    await expect(
      sql`update tema.companies set code = 'changed' where id = ${company.rows[0]?.id}`.execute(t.worker),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot read or write people, sign-in data, consents, settings tables or the log', async () => {
    const refused = [
      'tema.users',
      'tema.memberships',
      'tema.roles',
      'tema.consents',
      'tema.access_codes',
      'tema.access_code_redemptions',
      'tema.auth_accounts',
      'tema.auth_sessions',
      'tema.auth_two_factors',
      'tema.auth_passkeys',
      'tema.auth_verifications',
      'tema.auth_rate_limits',
      'tema.config_versions',
      'tema.config_approvals',
      'tema.dictionary_revisions',
      'tema.slas',
      'tema.rejection_reasons',
      'tema.job_outbox',
      'audit.entries',
      'audit.chain_heads',
      'audit.anchors',
      'audit.read_events',
      'audit.read_batches',
    ];
    for (const table of refused) {
      await expect(
        sql`select 1 from ${sql.table(table)} limit 1`.execute(t.worker),
        table,
      ).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(
      sql`insert into audit.entries (company_id) values (gen_random_uuid())`.execute(t.worker),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(sql`delete from audit.entries`.execute(t.worker)).rejects.toMatchObject({ code: '42501' });
    await expect(sql`select tema.actor_company_ids()`.execute(t.worker)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('reads settings only through the accessors', async () => {
    const { rows } = await sql<{ ai: boolean }>`select ai_enabled as ai from tema.ai_switches()`.execute(
      t.worker,
    );
    expect(rows[0]?.ai).toBe(false);
    const effective = await sql<{
      n: number;
    }>`select count(*)::int as n from tema.effective_settings(null)`.execute(t.worker);
    expect(effective.rows[0]?.n).toBeGreaterThanOrEqual(0);
  });
});
