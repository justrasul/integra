import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The worker role tema_worker (docs/plans/stage-1.md §E.1; DB, runs here). Connects as tema_worker and
// checks every grant of slice 1.1, and the refusals: the role sees reference data without person IDs and
// may enqueue jobs and append registered system audit entries, nothing else. Later slices add their lines
// to EXPECTED_* in the migration that grants them: slice 1.3 the intake and topic tables of §E.1
// (migrations 20261214160000, 20261214170000, 20261214180000); slice 1.4 the routing proposals, the
// keywords of a line and tema.routing_candidates (migration 20261214231000), and the refusals of the
// decision tables (20261214231100). The queue role tema_queue (review of slice 1.1,
// migration 20261213160000) is checked the same way. All data is fictional.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.close();
});

/** Table-level privileges of tema_worker in every schema but the catalogs. */
const EXPECTED_TABLE_PRIVILEGES = [
  // Slice 1.3 (§E.1): the pipeline reads every row of the content tables; it is not a person.
  'tema.card_drafts SELECT',
  'tema.clarifying_questions SELECT',
  'tema.companies SELECT',
  // Slice 1.2 (migration 20261214100000): the registry of consent text versions, no person in it.
  'tema.consent_text_versions SELECT',
  'tema.content_segments SELECT',
  'tema.content_texts SELECT',
  // Slice 1.4 (§E.1): the routing rules' proposals, read and written by the pipeline.
  'tema.routing_proposals SELECT',
  'tema.stage_transitions SELECT',
  'tema.stages SELECT',
  'tema.submissions SELECT',
  'tema.topic_card_versions SELECT',
  'tema.topics SELECT',
];
/** The reference columns without person IDs (default_curator_id, head_user_id; migration 20261213180000). */
const REFERENCE_COLUMNS = [
  'active',
  'code',
  'company_id',
  'created_at',
  'id',
  'name_i18n',
  'revision',
  'updated_at',
];
/** Column-level privileges where there is no table-level one. */
const EXPECTED_COLUMN_PRIVILEGES = [
  // Slice 1.4: a line's routing keywords, reference data without a person.
  ...[...REFERENCE_COLUMNS, 'keywords_i18n'].sort().map((c) => `tema.business_lines.${c} SELECT`),
  // Slice 1.3: drafts of origin rules or ai (the policy), never created_by.
  ...[
    'field_sources',
    'fields',
    'language',
    'language_source',
    'llm_call_id',
    'origin',
    'readback',
    'revision',
    'submission_id',
  ].map((c) => `tema.card_drafts.${c} INSERT`),
  ...['chosen_by', 'field', 'question_key', 'submission_id'].map(
    (c) => `tema.clarifying_questions.${c} INSERT`,
  ),
  ...[
    'confidence',
    'flags',
    'hidden',
    'language',
    'locator',
    'ordinal',
    'source_id',
    'source_kind',
    'submission_id',
    'text',
  ].map((c) => `tema.content_segments.${c} INSERT`),
  // Machine and sample rows only (the policy), never created_by; the guard refuses them until slice 1.6.
  ...[
    'engine',
    'engine_detail',
    'field',
    'is_canonical',
    'is_original',
    'llm_call_id',
    'locale',
    'owner_id',
    'owner_type',
    'source_sha256',
    'text',
  ].map((c) => `tema.content_texts.${c} INSERT`),
  ...REFERENCE_COLUMNS.map((c) => `tema.departments.${c} SELECT`),
  'tema.job_outbox.payload INSERT',
  'tema.job_outbox.queue INSERT',
  'tema.job_outbox.singleton_key INSERT',
  'tema.job_outbox.start_after INSERT',
  // Slice 1.4: a proposal names its target and rules; the guard sets created_at.
  ...[
    'explanation',
    'id',
    'proposed_business_line_id',
    'proposed_company_id',
    'proposed_curator_id',
    'proposed_department_id',
    'settings_version_id',
    'topic_id',
    'topic_revision',
  ].map((c) => `tema.routing_proposals.${c} INSERT`),
  // assess and reassess as the system (the policy and the guard), never actor_id.
  ...['action', 'actor_role', 'revision', 'topic_id'].map((c) => `tema.stage_transitions.${c} INSERT`),
  'tema.submissions.state UPDATE',
  ...['assessment_mode', 'assessment_reason', 'revision', 'stage_id', 'updated_at'].map(
    (c) => `tema.topics.${c} UPDATE`,
  ),
];
/** Callable functions in tema and audit (trigger functions cannot be called and are left out). */
const EXPECTED_FUNCTIONS = [
  'audit.append',
  'tema.actor_id',
  'tema.ai_switches',
  'tema.ai_task_codes',
  // Slice 1.2 (migration 20261214100000, §E.1): the live consent state of a person, for every model task.
  'tema.current_consent_text_version',
  'tema.effective_settings',
  'tema.foreign_path_gate_open',
  'tema.holding_id',
  // Slice 1.3: the value checks of three CHECK constraints, which need EXECUTE of the inserting role.
  'tema.is_card_fields',
  'tema.is_field_sources',
  'tema.is_i18n_name',
  'tema.is_locator',
  // Slice 1.4: the value checks of the proposal's explanation.
  'tema.is_routing_code_value',
  'tema.is_routing_explanation',
  'tema.job_payload_valid',
  'tema.job_singleton_key_valid',
  'tema.live_consents',
  // Slice 1.4 (§E.1): curator candidates for a proposal, membership and user IDs only.
  'tema.routing_candidates',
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

  it('has exactly the table, column and function privileges of slices 1.1 to 1.4', async () => {
    const tables = await sql<{ p: string }>`
      select c.oid::regclass::text || ' ' || p.privilege_type as p
        from pg_class c join pg_namespace n on n.oid = c.relnamespace,
             lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) p
       where n.nspname not in ('pg_catalog', 'information_schema') and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
         and p.grantee = 'tema_worker'::regrole
       order by 1`.execute(t.owner);
    expect(cOrder(tables.rows.map((r) => r.p))).toEqual(EXPECTED_TABLE_PRIVILEGES);

    const columns = await sql<{ p: string }>`
      select c.oid::regclass::text || '.' || a.attname || ' ' || p.privilege_type as p
        from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace,
             lateral aclexplode(a.attacl) p
       where n.nspname not in ('pg_catalog', 'information_schema') and a.attacl is not null
         and p.grantee = 'tema_worker'::regrole
       order by 1`.execute(t.owner);
    expect(cOrder(columns.rows.map((r) => r.p))).toEqual(EXPECTED_COLUMN_PRIVILEGES);

    const functions = await sql<{ f: string }>`
      select distinct n.nspname || '.' || p.proname as f
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('tema', 'audit') and p.prorettype <> 'trigger'::regtype
         and has_function_privilege('tema_worker', p.oid, 'EXECUTE')
       order by 1`.execute(t.owner);
    expect(cOrder(functions.rows.map((r) => r.f))).toEqual(EXPECTED_FUNCTIONS);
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
    // Lines and departments without the person they name (review of slice 1.1, migration 20261213180000).
    await expect(
      sql`select id, code, name_i18n from tema.business_lines`.execute(t.worker),
    ).resolves.toBeDefined();
    for (const [table, column] of [
      ['business_lines', 'default_curator_id'],
      ['departments', 'head_user_id'],
    ] as const) {
      await expect(
        sql`select ${sql.ref(column)} from ${sql.table(`tema.${table}`)}`.execute(t.worker),
        `${table}.${column}`,
      ).rejects.toMatchObject({ code: '42501' });
      await expect(
        sql`select * from ${sql.table(`tema.${table}`)}`.execute(t.worker),
        `${table}.*`,
      ).rejects.toMatchObject({ code: '42501' });
    }
    const policies = await sql<{ p: string }>`
      select tablename || ' ' || policyname || ' ' || cmd as p from pg_policies
       where 'tema_worker' = any(roles) order by 1`.execute(t.owner);
    expect(cOrder(policies.rows.map((r) => r.p))).toEqual([
      'business_lines business_lines_worker_read SELECT',
      'card_drafts card_drafts_worker_insert INSERT',
      'card_drafts card_drafts_worker_read SELECT',
      'clarifying_questions clarifying_questions_worker_insert INSERT',
      'clarifying_questions clarifying_questions_worker_read SELECT',
      'companies companies_worker_read SELECT',
      'consent_text_versions consent_text_versions_worker_read SELECT',
      'content_segments content_segments_worker_insert INSERT',
      'content_segments content_segments_worker_read SELECT',
      'content_texts content_texts_worker_insert INSERT',
      'content_texts content_texts_worker_read SELECT',
      'departments departments_worker_read SELECT',
      'job_outbox job_outbox_worker_insert INSERT',
      'routing_proposals routing_proposals_worker_insert INSERT',
      'routing_proposals routing_proposals_worker_read SELECT',
      'stage_transitions stage_transitions_worker_insert INSERT',
      'stage_transitions stage_transitions_worker_read SELECT',
      'stages stages_worker_read SELECT',
      'submissions submissions_worker_read SELECT',
      'submissions submissions_worker_update UPDATE',
      'topic_card_versions topic_card_versions_worker_read SELECT',
      'topics topics_worker_read SELECT',
      'topics topics_worker_update UPDATE',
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
      'tema.data_subject_requests',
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
      // Slice 1.3: the topic counter is written only by tema.next_topic_number at registration.
      'tema.topic_counters',
      // Slice 1.4 (§E.1): who routed, declared, decided or escalated; the worker sees none of it.
      'tema.routing_events',
      'tema.conflict_declarations',
      'tema.decisions',
      'tema.escalations',
      'tema.escalation_resolutions',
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

  it('cannot number, register or route a topic, nor read who decides (slice 1.3)', async () => {
    for (const call of [
      sql`select tema.next_topic_number(2026)`,
      sql`select tema.format_topic_id(2026, 1)`,
      sql`select tema.topic_year(now())`,
      sql`select tema.topic_transition_allowed('route', 'scored', 'active', false, 'protocol_office')`,
      sql`select * from tema.intake_choices()`,
      sql`insert into tema.topics (submission_id, original_language, language_source, card_version_id)
          values (gen_random_uuid(), 'en', 'detected', gen_random_uuid())`,
      sql`insert into tema.topic_card_versions (topic_id, card_draft_id, fields)
          values (gen_random_uuid(), gen_random_uuid(), '{}')`,
      sql`insert into tema.submissions (author_id, company_id, confidentiality, input_locale, ai_route,
                                        consent_personal_data_id)
          values (gen_random_uuid(), gen_random_uuid(), 1, 'en', '{}', gen_random_uuid())`,
      sql`update tema.topics set company_id = company_id, curator_id = null`,
      sql`update tema.submissions set proposed_company_id = null`,
      sql`select subject_topic_id, refusal_reason_id, response_text_id from tema.data_subject_requests`,
      // Slice 1.4: routing, deciding, resubmitting and the person-facing reads are a person's, never the
      // worker's (20261214231100, 20261214231200).
      sql`select * from tema.route_topic(gen_random_uuid(), 2, gen_random_uuid(), null, null, null, null)`,
      sql`select * from tema.decide_topic(gen_random_uuid(), 3, gen_random_uuid(), gen_random_uuid(), 'take',
                                          'curator', null, null, '{}', null)`,
      sql`select * from tema.resubmit_topic(gen_random_uuid(), 4, gen_random_uuid())`,
      sql`select * from tema.author_topic_decisions(gen_random_uuid())`,
      sql`select * from tema.topic_author_ref(gen_random_uuid())`,
      sql`select * from tema.conflict_parties(gen_random_uuid())`,
      sql`select * from tema.topic_rights(gen_random_uuid())`,
      sql`select tema.topic_visible_to_actor(t) from tema.topics t limit 1`,
      sql`select * from audit.topic_extract(gen_random_uuid())`,
      sql`insert into tema.conflict_declarations (topic_id, topic_revision, user_id, has_conflict, relation)
          values (gen_random_uuid(), 3, gen_random_uuid(), false, 'none')`,
      sql`update tema.business_lines set keywords_i18n = '{}'`,
    ]) {
      await expect(call.execute(t.worker)).rejects.toMatchObject({ code: '42501' });
    }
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

/** Every privilege of a role outside the catalogs: tables, columns, callable functions, schemas. */
async function privilegesOf(role: string): Promise<string[]> {
  const { rows } = await sql<{ p: string }>`
    select c.oid::regclass::text || ' ' || p.privilege_type as p
      from pg_class c join pg_namespace n on n.oid = c.relnamespace,
           lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) p
     where n.nspname not in ('pg_catalog', 'information_schema') and p.grantee = ${role}::regrole
    union all
    select c.oid::regclass::text || '.' || a.attname || ' ' || p.privilege_type
      from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace,
           lateral aclexplode(a.attacl) p
     where n.nspname not in ('pg_catalog', 'information_schema') and a.attacl is not null
       and p.grantee = ${role}::regrole
    union all
    select distinct 'function ' || n.nspname || '.' || p.proname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('tema', 'audit', 'pgboss') and p.prorettype <> 'trigger'::regtype
       and has_function_privilege(${role}, p.oid, 'EXECUTE')
    union all
    select 'schema ' || nspname || ' ' || priv
      from pg_namespace, unnest(array['USAGE', 'CREATE']) priv
     where nspname in ('tema', 'audit', 'pgboss') and has_schema_privilege(${role}, oid, priv)
    order by 1`.execute(t.owner);
  return cOrder(rows.map((r) => r.p));
}

describe('tema_queue', () => {
  it('is the session user of the queue handle, a login role with no power and no membership', async () => {
    const { rows } = await sql<{ session: string }>`select session_user::text as session`.execute(t.queue);
    expect(rows[0]?.session).toBe('tema_queue');
    const role = await sql<Record<string, boolean | number>>`
      select rolcanlogin, rolsuper, rolinherit, rolbypassrls, rolcreaterole, rolcreatedb, rolreplication,
             (select count(*)::int from pg_auth_members m where m.member = r.oid) as member_of
        from pg_roles r where rolname = 'tema_queue'`.execute(t.owner);
    expect(role.rows[0]).toEqual({
      rolcanlogin: true,
      rolsuper: false,
      rolinherit: false,
      rolbypassrls: false,
      rolcreaterole: false,
      rolcreatedb: false,
      rolreplication: false,
      member_of: 0,
    });
  });

  it('reads and marks the outbox and uses schema pgboss, nothing else (before pg-boss installs its tables)', async () => {
    expect(await privilegesOf('tema_queue')).toEqual([
      // Executable by every role that may use schema tema; neither reads a table.
      'function tema.actor_id',
      'function tema.is_i18n_name',
      'function tema.job_payload_valid',
      'function tema.job_singleton_key_valid',
      'schema pgboss CREATE',
      'schema pgboss USAGE',
      'schema tema USAGE',
      'tema.job_outbox SELECT',
      'tema.job_outbox.dispatched_at UPDATE',
    ]);
    for (const table of ['tema.users', 'tema.companies', 'tema.config_versions', 'audit.entries']) {
      await expect(
        sql`select 1 from ${sql.table(table)} limit 1`.execute(t.queue),
        table,
      ).rejects.toMatchObject({
        code: '42501',
      });
    }
    await expect(sql`select * from audit.append('{}')`.execute(t.queue)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('is the only login role that can use schema pgboss or read the outbox', async () => {
    const { rows } = await sql<{ role: string; usage: boolean; create: boolean; outbox: boolean }>`
      select r.rolname as role, has_schema_privilege(r.rolname, 'pgboss', 'USAGE') as usage,
             has_schema_privilege(r.rolname, 'pgboss', 'CREATE') as create,
             has_table_privilege(r.rolname, 'tema.job_outbox', 'SELECT') as outbox
        from pg_roles r
       where r.rolname in ('tema_app', 'tema_auth', 'tema_auditor', 'tema_worker', 'tema_queue')
       order by 1`.execute(t.owner);
    expect(rows).toEqual([
      { role: 'tema_app', usage: false, create: false, outbox: false },
      { role: 'tema_auditor', usage: false, create: false, outbox: false },
      { role: 'tema_auth', usage: false, create: false, outbox: false },
      { role: 'tema_queue', usage: true, create: true, outbox: true },
      { role: 'tema_worker', usage: false, create: false, outbox: false },
    ]);
    await expect(sql`create table pgboss.probe (x text)`.execute(t.app)).rejects.toMatchObject({
      code: '42501',
    });
  });
});

/**
 * Sorts by code point (the "C" collation): the database's `order by` follows the cluster's collation,
 * which differs between the build container (C) and the CI service (en_US), e.g. for `stage_transitions`
 * against `stages`.
 */
function cOrder(values: string[]): string[] {
  return [...values].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}
