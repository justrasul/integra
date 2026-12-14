import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadActor } from '../src/modules/access/actor';
import { type AuthRuntime, createAuthPool, createAuthRuntime } from '../src/modules/access/auth';
import { dictionaries } from '../src/modules/config';
import {
  currentTotp,
  DEFAULT_DEMO_PASSWORD,
  DEMO_ACCOUNTS,
  DEMO_EARLIER_CONSENT_VERSION,
  DemoModeError,
  demoAccounts,
  demoPassword,
  isDemo,
} from '../src/modules/demo';
import { DEMO_REJECTION_REASONS } from '../src/modules/demo/holding';
import {
  cookieHeaders,
  formatSeedSummary,
  SeedRefusedError,
  SeedStateError,
  type SeedSummary,
  seedDemo,
  seedRefusal,
} from '../src/modules/demo/seed';
import { DEMO_FUNNEL_TOPICS, DEMO_TOPICS } from '../src/modules/demo/topics';
import { TOPIC_ID_RE } from '../src/modules/pipeline';
import { sql, withActor } from '../src/platform/db';
import { resetEnvForTests } from '../src/platform/env';
import { addCompany } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The demo seed on a fresh test database: what it creates, that every chain verifies, that a second
// run writes nothing, that the demo companies are isolated from each other, and that the demo helpers
// answer only in demo mode. All data is the seed's own fictional data.

const SECRET = 'test-secret-for-seed-tests-0123456789abcdef';
const BASE_URL = 'http://localhost:3000';
const DEMO_ENV = { NODE_ENV: 'test', TEMA_DEPLOYMENT: 'test', TEMA_DEMO: '1' };

let t: TestDatabase;
let runtime: AuthRuntime;
let first: SeedSummary;

const savedEnv = { TEMA_DEMO: process.env.TEMA_DEMO, TEMA_DEPLOYMENT: process.env.TEMA_DEPLOYMENT };

function setDemoEnv(values: { TEMA_DEMO?: string; TEMA_DEPLOYMENT?: string }): void {
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetEnvForTests();
}

beforeAll(async () => {
  t = await createTestDatabase();
  first = await seedDemo({ urls: t.urls, secret: SECRET, baseURL: BASE_URL, environment: DEMO_ENV });
  runtime = createAuthRuntime({
    pool: createAuthPool(t.urls.auth),
    secret: SECRET,
    baseURL: BASE_URL,
    rateLimit: false,
  });
}, 180_000);

afterEach(() => setDemoEnv({ TEMA_DEMO: '1', TEMA_DEPLOYMENT: 'test' }));

afterAll(async () => {
  setDemoEnv(savedEnv);
  await runtime?.authDb.destroy();
  await t?.close();
});

async function userId(email: string): Promise<string> {
  const row = await t.owner
    .selectFrom('tema.users')
    .select('id')
    .where('email', '=', email)
    .executeTakeFirstOrThrow();
  return row.id;
}

async function companyIds(...codes: string[]): Promise<string[]> {
  const rows = await t.owner.selectFrom('tema.companies').select('id').where('code', 'in', codes).execute();
  return rows.map((r) => r.id);
}

async function actionCounts(): Promise<Record<string, number>> {
  const rows = await sql<{ action: string; n: number }>`
    select action, count(*)::int as n from audit.entries group by action`.execute(t.owner);
  return Object.fromEntries(rows.rows.map((r) => [r.action, r.n]));
}

describe('seed on a fresh database', () => {
  it('creates the fictional holding and the audit chains verify', () => {
    expect(first.outcome).toBe('seeded');
    expect(first.counts).toEqual({
      companies: 6,
      businessLines: 9,
      departments: 9,
      stages: 9,
      slas: 6,
      rejectionReasons: 8,
      settingsVersions: 2,
      calendarVersions: 1,
      users: 9,
      staff: 7,
      authors: 2,
      memberships: 9,
      accessCodes: 3,
      openAccessCodes: 1,
      topics: 12,
    });
    expect(first.openAccessCode).toMatch(/^TEMA-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(first.openAccessCodeHint).not.toBeNull();
    expect(first.passwordSource).toBe('default');
    expect(first.verification).toMatchObject({ ok: true, problemCount: 0 });
    expect(first.verification.entries).toBeGreaterThan(0);
    expect(formatSeedSummary(first)).toContain(first.openAccessCode);
  });

  it('logs every write, through the services wherever a person could act', async () => {
    const counts = await actionCounts();
    expect(counts).toMatchObject({
      // Root company, settings v1, first protocol-office membership, the earlier author's consent
      // wording, completion marker.
      'system.seeded': 5,
      // 5 companies, 9 business lines, 9 departments, 9 stages, 6 deadlines, 8 rejection reasons.
      'dictionary.created': 46,
      // The retired rejection reason (slice 1.4).
      'dictionary.deactivated': 1,
      // Two default curators and a department head.
      'dictionary.updated': 3,
      // 7 staff and 2 authors (the redemption logs the author's account).
      'user.created': 9,
      // 6 staff roles by the protocol office, 2 author memberships by redemption.
      'membership.granted': 8,
      'auth.two_factor_enabled': 7,
      'access_code.issued': 3,
      'access_code.redeemed': 2,
      // Personal data and the AI choice of each author.
      'consent.recorded': 4,
      // The author's two requests; the protocol office answered one.
      'dsr.received': 2,
      'dsr.answered': 1,
      // The fictional work calendar and settings version 2, proposed by the protocol office; the top
      // executive approved the settings.
      'config.proposed': 2,
      'config.approved': 1,
      // Twelve fictional topics through the intake module (slice 1.3 four, slice 1.4 eight): one rule
      // draft each from the text, one more for each answer that fills a field (twelve asks and a company).
      'submission.created': 12,
      'submission.text_added': 12,
      'card.drafted': 25,
      'clarification.asked': 15,
      'clarification.answered': 13,
      'submission.ready_for_confirmation': 12,
      'topic.registered': 12,
      // Eleven scored by the scoring step as the system; one held back at stage New. Each scored topic
      // gets a routing proposal in the same step (slice 1.4).
      'topic.assessed': 11,
      'routing.proposed': 11,
      // Slice 1.4: the protocol office routes the eight funnel topics to curator A, writing the English
      // title and summary of the seven Russian cards (one entry per text); curator A declares on six (one
      // with a conflict) and decides on five.
      'topic.routed': 8,
      'content.canonical_written': 14,
      'conflict.declared': 6,
      'topic.taken': 1,
      'topic.returned': 2,
      'topic.rejected': 1,
      'topic.escalated': 1,
    });
    const bySystem = await t.owner
      .selectFrom('audit.entries')
      .select(['action', 'subject_type'])
      .where('actor_role', '=', 'system')
      .execute();
    expect(new Set(bySystem.map((e) => e.action))).toEqual(
      new Set(['system.seeded', 'user.created', 'topic.assessed', 'routing.proposed']),
    );
    const withAddress = await sql<{ n: number }>`
      select count(*)::int as n from audit.entries where body like '%@%'`.execute(t.owner);
    expect(withAddress.rows[0]?.n).toBe(0);
  });

  it('starts every dictionary row with its revision, keeps settings v1 and the calendar as unapproved drafts and puts settings v2 in force', async () => {
    const revisions = await sql<{ missing: number }>`
      select count(*)::int as missing from (
        select id, 'company' as kind from tema.companies union all
        select id, 'business_line' from tema.business_lines union all
        select id, 'department' from tema.departments union all
        select id, 'stage' from tema.stages union all
        select id, 'sla' from tema.slas union all
        select id, 'rejection_reason' from tema.rejection_reasons) d
      where not exists (select 1 from tema.dictionary_revisions r
                         where r.entity_id = d.id and r.kind = d.kind and r.revision = 1)`.execute(t.owner);
    expect(revisions.rows[0]?.missing).toBe(0);
    const settings = await t.owner
      .selectFrom('tema.config_versions')
      .selectAll()
      .where('kind', '=', 'settings')
      .execute();
    expect(settings.map((v) => v.version).sort()).toEqual([1, 2]);
    const v1 = settings.find((v) => v.version === 1);
    const v2 = settings.find((v) => v.version === 2);
    expect(v1).toMatchObject({ company_id: null, created_by: null });
    expect(v1?.note).toContain('draft — to be approved');
    // Version 2: proposed by the protocol office, every AI switch off, the three content locales.
    expect(v2).toMatchObject({ company_id: null, created_by: await userId('protocol.office@example.com') });
    expect(v2?.note).toContain('draft — to be approved');
    expect(v2?.content).toMatchObject({
      schemaVersion: 2,
      ai: { enabled: false, foreignPath: { enabled: false } },
      languages: { contentLocales: ['kk', 'ru', 'en'] },
    });
    const calendars = await t.owner
      .selectFrom('tema.config_versions')
      .selectAll()
      .where('kind', '=', 'calendar')
      .execute();
    expect(calendars).toHaveLength(1);
    expect(calendars[0]).toMatchObject({ version: 1, company_id: null });
    expect(calendars[0]?.created_by).not.toBeNull();
    expect(calendars[0]?.note).toContain('draft — to be approved');
    expect(calendars[0]?.content).toMatchObject({ source: { kind: 'fictional' } });
    const approvals = await t.owner
      .selectFrom('tema.config_approvals')
      .select(['config_version_id', 'approved_by'])
      .execute();
    expect(approvals).toEqual([
      { config_version_id: v2?.id, approved_by: await userId('top.executive@example.com') },
    ]);
  });

  it('gives staff a second factor and makes them employees; the author joined by code', async () => {
    const users = await t.owner
      .selectFrom('tema.users')
      .select(['email', 'kind', 'two_factor_enabled', 'sponsor_id'])
      .execute();
    for (const spec of DEMO_ACCOUNTS) {
      const user = users.find((u) => u.email === spec.email);
      expect(user, spec.email).toBeDefined();
      expect(user?.email.endsWith('@example.com')).toBe(true);
      if (spec.staff)
        expect(user).toMatchObject({ kind: 'employee', two_factor_enabled: true, sponsor_id: null });
      else expect(user).toMatchObject({ kind: 'external', two_factor_enabled: false });
    }
    const author = users.find((u) => u.email === 'author@example.com');
    expect(author?.sponsor_id).toBe(await userId('curator.a@example.com'));
  });

  it('seats the earlier author at the earlier wording, so they must re-accept (slice 1.2)', async () => {
    const earlierId = await userId('earlier.author@example.com');
    const consents = await t.owner
      .selectFrom('tema.consents')
      .select(['purpose', 'granted', 'text_version', 'withdrawn_at'])
      .where('user_id', '=', earlierId)
      .orderBy('purpose')
      .execute();
    expect(consents).toEqual([
      {
        purpose: 'ai_processing',
        granted: true,
        text_version: DEMO_EARLIER_CONSENT_VERSION,
        withdrawn_at: null,
      },
      {
        purpose: 'personal_data',
        granted: true,
        text_version: DEMO_EARLIER_CONSENT_VERSION,
        withdrawn_at: null,
      },
    ]);
    // Read as the person, as the application does (live consents are read with an actor).
    const live = await withActor(t.app, { userId: earlierId }, (tx) =>
      sql<{
        personal_data: boolean;
        ai_processing: string;
        accepted_version: string | null;
      }>`
      select personal_data, ai_processing, accepted_version from tema.live_consents(${earlierId}::uuid)`.execute(
        tx,
      ),
    );
    expect(live.rows[0]).toEqual({
      personal_data: false,
      ai_processing: 'none',
      accepted_version: DEMO_EARLIER_CONSENT_VERSION,
    });
    // The guard is back on after the arrangement: an insert at the earlier wording is refused.
    await expect(
      sql`insert into tema.consents (user_id, purpose, granted, text_version, locale, channel)
          values (${earlierId}::uuid, 'personal_data', true, ${DEMO_EARLIER_CONSENT_VERSION}, 'en', 'web')`.execute(
        t.owner,
      ),
    ).rejects.toThrow();
    // The demo author is at the current wording.
    const authorId = await userId('author@example.com');
    const authorLive = await withActor(t.app, { userId: authorId }, (tx) =>
      sql<{ personal_data: boolean; ai_processing: string }>`
        select personal_data, ai_processing from tema.live_consents(${authorId}::uuid)`.execute(tx),
    );
    expect(authorLive.rows[0]).toEqual({ personal_data: true, ai_processing: 'granted' });
  });

  it('files two requests for the author: a copy answered by the protocol office, an objection still open', async () => {
    const rows = await t.owner
      .selectFrom('tema.data_subject_requests')
      .select(['user_id', 'kind', 'status', 'answered_by', 'due_at'])
      .orderBy('kind')
      .execute();
    expect(rows).toEqual([
      {
        user_id: await userId('author@example.com'),
        kind: 'access',
        status: 'answered',
        answered_by: await userId('protocol.office@example.com'),
        due_at: null,
      },
      {
        user_id: await userId('author@example.com'),
        kind: 'objection',
        status: 'open',
        answered_by: null,
        due_at: null,
      },
    ]);
  });
});

describe('the author topics (slice 1.3)', () => {
  it('registers the fictional topics in three languages, all scored "Not AI-assessed" but one still New', async () => {
    const authorId = await userId('author@example.com');
    const topics = await sql<{
      public_id: string;
      stage: string;
      assessment_mode: string;
      assessment_reason: string | null;
      original_language: string;
      author_id: string;
      confidentiality: number;
    }>`
      select t.public_id, s.code as stage, t.assessment_mode, t.assessment_reason, t.original_language,
             t.author_id, t.confidentiality
        from tema.topics t join tema.stages s on s.id = t.stage_id
       order by t.public_id`.execute(t.owner);
    const specs = [...DEMO_TOPICS, ...DEMO_FUNNEL_TOPICS];
    expect(topics.rows).toHaveLength(specs.length);
    for (const row of topics.rows) {
      expect(row.public_id).toMatch(TOPIC_ID_RE);
      expect(row).toMatchObject({ author_id: authorId, confidentiality: 1 });
    }
    // Registered in the order of DEMO_TOPICS, then DEMO_FUNNEL_TOPICS, so the numbers follow it; the
    // summary maps each spec key to its topic ID.
    expect(topics.rows.map((r) => r.public_id)).toEqual(specs.map((spec) => first.topics[spec.key]));
    expect(
      topics.rows
        .slice(0, DEMO_TOPICS.length)
        .map((r) => [r.original_language, r.stage, r.assessment_mode, r.assessment_reason]),
    ).toEqual(
      DEMO_TOPICS.map((spec) =>
        spec.stage === 'scored'
          ? [spec.language, 'scored', 'not_ai_assessed', 'settings_off']
          : [spec.language, 'new', 'pending', null],
      ),
    );
    for (const row of topics.rows.slice(DEMO_TOPICS.length)) {
      expect(row).toMatchObject({ assessment_mode: 'not_ai_assessed', assessment_reason: 'settings_off' });
    }
    expect(new Set(topics.rows.map((r) => r.original_language))).toEqual(new Set(['kk', 'ru', 'en']));
    // The seed ran the scoring step itself; nothing waits in the outbox.
    const outbox = await sql<{ n: number }>`select count(*)::int as n from tema.job_outbox`.execute(t.owner);
    expect(outbox.rows[0]?.n).toBe(0);
  });

  it('reads the amount, the date and the company from the fictional texts by rule', async () => {
    const cards = await sql<{ fields: Record<string, unknown>; company: string | null }>`
      select v.fields, c.code as company
        from tema.topic_card_versions v
        join tema.topics t on t.id = v.topic_id
        left join tema.companies c on c.id = (v.fields->>'proposed_company_id')::uuid
       order by t.public_id`.execute(t.owner);
    expect(
      cards.rows.map((r) => [r.company, r.fields.amount_minor ?? null, r.fields.currency ?? null]),
    ).toEqual([
      ['demo-roads', '4000000000', 'KZT'],
      ['demo-roads', '2500000000', 'KZT'],
      ['demo-energy', '12000000', 'USD'],
      ['demo-energy', null, null],
      // Slice 1.4: the construction group's funnel topics.
      ['demo-construction', '600000000', 'KZT'],
      ['demo-construction', '500000000', 'KZT'],
      ['demo-construction', '1800000000', 'KZT'],
      ['demo-construction', '300000000', 'KZT'],
      ['demo-construction', '700000000', 'KZT'],
      ['demo-construction', '200000000', 'KZT'],
      ['demo-construction', '90000000000', 'KZT'],
      ['demo-construction', '400000000', 'KZT'],
    ]);
    expect(cards.rows.slice(0, 4).map((r) => r.fields.timeline_date ?? null)).toEqual([
      '2027-06-30',
      '2027-09-01',
      '2027-03-31',
      null,
    ]);
  });
});

describe('the human funnel (slice 1.4)', () => {
  it('proposes a route for every scored topic, naming the line by keyword where the card mentions one', async () => {
    const rows = await sql<{
      public_id: string;
      company: string;
      line: string | null;
      curator: string | null;
      explanation: { rule_ids: string[]; line_via: string | null; candidates: number };
    }>`
      select t.public_id, c.code as company, l.code as line, u.email as curator, p.explanation
        from tema.routing_proposals p
        join tema.topics t on t.id = p.topic_id
        join tema.companies c on c.id = p.proposed_company_id
        left join tema.business_lines l on l.id = p.proposed_business_line_id
        left join tema.users u on u.id = p.proposed_curator_id
       order by t.public_id`.execute(t.owner);
    const funnel = new Set(DEMO_FUNNEL_TOPICS.map((spec) => first.topics[spec.key]));
    expect(rows.rows).toHaveLength(11);
    for (const row of rows.rows.filter((r) => funnel.has(r.public_id))) {
      expect(row).toMatchObject({
        company: 'demo-construction',
        line: 'residential',
        curator: 'curator.a@example.com',
      });
      expect(row.explanation.rule_ids).toEqual([
        'company.from_card',
        'line.keyword',
        'curator.single_candidate',
      ]);
    }
  });

  it('routes the funnel topics to curator A and leaves each where its spec says', async () => {
    const rows = await sql<{
      public_id: string;
      stage: string;
      state: string;
      company: string;
      curator: string | null;
      routed: boolean;
      escalated: boolean;
    }>`
      select t.public_id, s.code as stage, t.state, c.code as company, u.email as curator,
             t.routed_at is not null as routed,
             exists (select 1 from tema.escalations e
                      where e.topic_id = t.id
                        and not exists (select 1 from tema.escalation_resolutions r
                                         where r.escalation_id = e.id)) as escalated
        from tema.topics t
        join tema.stages s on s.id = t.stage_id
        join tema.companies c on c.id = t.company_id
        left join tema.users u on u.id = t.curator_id`.execute(t.owner);
    const byId = new Map(rows.rows.map((r) => [r.public_id, r]));
    const expected: Record<string, { state: string; escalated: boolean }> = {
      routed: { state: 'active', escalated: false },
      taken: { state: 'active', escalated: false },
      returned: { state: 'returned', escalated: false },
      rejected: { state: 'rejected', escalated: false },
      escalated: { state: 'active', escalated: true },
      conflict: { state: 'active', escalated: false },
    };
    for (const spec of DEMO_FUNNEL_TOPICS) {
      const row = byId.get(first.topics[spec.key] ?? '');
      expect(row, spec.key).toMatchObject({
        company: 'demo-construction',
        curator: 'curator.a@example.com',
        routed: true,
        ...expected[spec.outcome],
      });
    }
    // The other topics still wait in the routing queue, or at stage New.
    for (const spec of DEMO_TOPICS) {
      expect(byId.get(first.topics[spec.key] ?? '')?.routed, spec.key).toBe(false);
    }
  });

  it('records the rejection with its dictionary reason and comment, and the declared conflict', async () => {
    const rejected = DEMO_FUNNEL_TOPICS.find((spec) => spec.outcome === 'rejected');
    const decision = await sql<{ kind: string; reason: string | null; comment: string | null }>`
      select d.kind, r.code as reason, c.text as comment
        from tema.decisions d
        join tema.topics t on t.id = d.topic_id
        left join tema.rejection_reasons r on r.id = d.rejection_reason_id
        left join tema.content_texts c on c.id = d.comment_text_id
       where t.public_id = ${first.topics[rejected?.key ?? ''] ?? ''}`.execute(t.owner);
    expect(decision.rows).toEqual([
      { kind: 'reject', reason: rejected?.reasonCode, comment: rejected?.comment },
    ]);
    const conflict = DEMO_FUNNEL_TOPICS.find((spec) => spec.outcome === 'conflict');
    const declarations = await sql<{ has_conflict: boolean; relation: string }>`
      select d.has_conflict, d.relation
        from tema.conflict_declarations d join tema.topics t on t.id = d.topic_id
       where t.public_id = ${first.topics[conflict?.key ?? ''] ?? ''}`.execute(t.owner);
    expect(declarations.rows).toEqual([{ has_conflict: true, relation: 'family' }]);
    // Curator A opened the conflict step (the parties, logged in the read lane) before each declaration.
    const reads = await sql<{ n: number }>`
      select count(*)::int as n from audit.read_events
       where subject_type = 'topic' and scope like 'conflict_parties:%'`.execute(t.owner);
    expect(reads.rows[0]?.n).toBe(6);
  });

  it('keeps one rejection reason hidden from authors and one retired, so the decision form offers neither', async () => {
    const rows = await t.owner
      .selectFrom('tema.rejection_reasons')
      .select(['code', 'visible_to_author', 'active'])
      .orderBy('sort_order')
      .execute();
    expect(rows).toEqual(
      DEMO_REJECTION_REASONS.map((r) => ({
        code: r.code,
        visible_to_author: r.visibleToAuthor ?? true,
        active: r.active ?? true,
      })),
    );
    expect(rows.filter((r) => !r.visible_to_author || !r.active).map((r) => r.code)).toEqual([
      'internal_security_review',
      'budget_year_closed',
    ]);
  });
});

describe('a second run', () => {
  it('writes nothing, reports the database as seeded and still verifies', async () => {
    const before = await actionCounts();
    const second = await seedDemo({ urls: t.urls, secret: SECRET, baseURL: BASE_URL, environment: DEMO_ENV });
    expect(second.outcome).toBe('already_seeded');
    expect(second.counts).toEqual(first.counts);
    expect(second.openAccessCode).toBeNull();
    expect(second.openAccessCodeHint).toBe(first.openAccessCodeHint);
    expect(second.verification.ok).toBe(true);
    expect(await actionCounts()).toEqual(before);
    expect(second.warnings).toEqual([]);
    expect(formatSeedSummary(second)).toContain('already seeded');
  });

  it('warns about witness files left from an earlier database, without touching them', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tema-seed-witness-'));
    try {
      await writeFile(path.join(dir, 'anchor-old.json'), '{}');
      const run = await seedDemo({
        urls: t.urls,
        secret: SECRET,
        baseURL: BASE_URL,
        environment: DEMO_ENV,
        witnessDir: dir,
      });
      expect(run.warnings).toHaveLength(1);
      expect(run.warnings[0]).toContain('witness.anchor_missing');
      expect(formatSeedSummary(run)).toContain('warning:');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('refuses a database that holds data without a completed seed', async () => {
    const other = await createTestDatabase();
    try {
      await addCompany(other, 'someone-elses-holding', null);
      await expect(
        seedDemo({ urls: other.urls, secret: SECRET, baseURL: BASE_URL, environment: DEMO_ENV }),
      ).rejects.toBeInstanceOf(SeedStateError);
      const companies = await other.owner.selectFrom('tema.companies').select('code').execute();
      expect(companies.map((c) => c.code)).toEqual(['someone-elses-holding']);
    } finally {
      await other.close();
    }
  });
});

describe('isolation between demo companies', () => {
  it('curator A sees nothing of the mining and metals group, and curator B nothing of construction', async () => {
    const groupA = await companyIds('demo-construction', 'demo-roads');
    const groupB = await companyIds('demo-mining-metals');
    const curatorA = await loadActor(t.app, await userId('curator.a@example.com'));
    const curatorB = await loadActor(t.app, await userId('curator.b@example.com'));
    if (!curatorA || !curatorB) throw new Error('demo curators missing');
    expect(curatorA.twoFactorEnabled).toBe(true);

    const companiesA = await dictionaries.list(t.app, curatorA, 'company');
    expect(companiesA.map((c) => c.code).sort()).toEqual(['demo-construction', 'demo-roads']);
    const linesA = await dictionaries.list(t.app, curatorA, 'business_line');
    const departmentsA = await dictionaries.list(t.app, curatorA, 'department');
    expect(linesA.length).toBeGreaterThan(0);
    for (const row of [...linesA, ...departmentsA]) expect(groupA).toContain(row.companyId);

    const companiesB = await dictionaries.list(t.app, curatorB, 'company');
    expect(companiesB.map((c) => c.code)).toEqual(['demo-mining-metals']);

    // Row-level security, read directly as curator A.
    const seen = await withActor(t.app, { userId: curatorA.userId }, async (tx) => ({
      companies: await tx.selectFrom('tema.companies').select('id').execute(),
      lines: await tx.selectFrom('tema.business_lines').select('company_id').execute(),
      departments: await tx.selectFrom('tema.departments').select('company_id').execute(),
      memberships: await tx.selectFrom('tema.memberships').select('company_id').execute(),
      users: await tx.selectFrom('tema.users').select('id').execute(),
      codes: await tx.selectFrom('tema.access_codes').select('company_id').execute(),
    }));
    const companyB = groupB[0];
    expect(companyB).toBeDefined();
    expect(seen.companies.map((r) => r.id)).not.toContain(companyB);
    for (const row of [...seen.lines, ...seen.departments, ...seen.memberships, ...seen.codes]) {
      expect(row.company_id).not.toBe(companyB);
    }
    expect(seen.users.map((u) => u.id)).not.toContain(curatorB.userId);
    // The author's, the open one and the earlier author's, all issued by curator A in construction.
    expect(seen.codes).toHaveLength(3);
  });
});

describe('demo helpers', () => {
  it('list the seeded accounts and give staff a one-time code the library accepts', async () => {
    setDemoEnv({ TEMA_DEMO: '1', TEMA_DEPLOYMENT: 'test' });
    expect(isDemo()).toBe(true);
    expect(demoPassword()).toBe(DEFAULT_DEMO_PASSWORD);
    const accounts = await demoAccounts({ runtime });
    expect(accounts.map((a) => a.email)).toEqual(DEMO_ACCOUNTS.map((a) => a.email));
    for (const a of accounts) expect(a.twoFactorEnabled).toBe(a.staff);

    const curator = accounts.find((a) => a.key === 'curator_a');
    if (!curator) throw new Error('curator A missing');
    const signIn = await runtime.auth.api.signInEmail({
      body: { email: curator.email, password: DEFAULT_DEMO_PASSWORD },
      returnHeaders: true,
    });
    expect(signIn.response).toMatchObject({ twoFactorRedirect: true });
    const pending = cookieHeaders(signIn.headers);
    expect(await runtime.auth.api.getSession({ headers: pending })).toBeNull();

    const totp = await currentTotp(curator.userId, { runtime });
    expect(totp.code).toMatch(/^\d{6}$/);
    expect(totp.period).toBe(30);
    expect(totp.secondsLeft).toBeGreaterThan(0);
    expect(totp.secondsLeft).toBeLessThanOrEqual(30);
    const verified = await runtime.auth.api.verifyTOTP({
      body: { code: totp.code },
      headers: pending,
      returnHeaders: true,
    });
    const session = await runtime.auth.api.getSession({ headers: cookieHeaders(verified.headers, pending) });
    expect(session?.user.id).toBe(curator.userId);
    await runtime.auth.api.signOut({ headers: cookieHeaders(verified.headers, pending) });
  });

  it('give no one-time code for the author or an unknown account', async () => {
    const author = await userId('author@example.com');
    await expect(currentTotp(author, { runtime })).rejects.toBeInstanceOf(DemoModeError);
    await expect(currentTotp('019b0000-0000-7000-8000-000000000000', { runtime })).rejects.toBeInstanceOf(
      DemoModeError,
    );
    await expect(currentTotp('not-a-uuid', { runtime })).rejects.toBeInstanceOf(DemoModeError);
  });

  it('refuse when TEMA_DEMO is off', async () => {
    setDemoEnv({ TEMA_DEMO: '0', TEMA_DEPLOYMENT: 'test' });
    expect(isDemo()).toBe(false);
    const curator = await userId('curator.a@example.com');
    await expect(demoAccounts({ runtime })).rejects.toBeInstanceOf(DemoModeError);
    await expect(currentTotp(curator, { runtime })).rejects.toBeInstanceOf(DemoModeError);
    expect(() => demoPassword()).toThrow(DemoModeError);
  });

  it('refuse in a staging or production deployment (SEC-F02: an allow-list, not "not production")', async () => {
    const curator = await userId('curator.a@example.com');
    const saved = { ...process.env };
    try {
      // A deployment that may hold real data passes the environment check only with its own secrets
      // (SEC-F06, SEC-F11): the placeholders of .env.example are replaced for this case.
      for (const name of Object.keys(process.env).filter((k) => /^DATABASE_\w+_URL$/.test(k))) {
        const url = new URL(process.env[name] ?? '');
        url.password = `strong-${name.toLowerCase()}-0123456789`;
        process.env[name] = url.toString();
      }
      process.env.AUTH_SECRET = 'a-session-secret-that-is-not-committed-anywhere-0123';
      process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
      for (const deployment of ['staging', 'production']) {
        setDemoEnv({ TEMA_DEMO: '0', TEMA_DEPLOYMENT: deployment });
        expect(isDemo(), deployment).toBe(false);
        await expect(currentTotp(curator, { runtime }), deployment).rejects.toBeInstanceOf(DemoModeError);
        expect(() => demoPassword(), deployment).toThrow(DemoModeError);
        // TEMA_DEMO=1 there does not even pass the environment check.
        setDemoEnv({ TEMA_DEMO: '1', TEMA_DEPLOYMENT: deployment });
        expect(() => isDemo(), deployment).toThrow(
          new RegExp(`TEMA_DEMO must not be enabled in a ${deployment}`),
        );
      }
      // A deployment name outside the list is refused, not treated as a demo.
      setDemoEnv({ TEMA_DEMO: '1', TEMA_DEPLOYMENT: 'qa' });
      expect(() => isDemo()).toThrow(/TEMA_DEPLOYMENT/);
    } finally {
      process.env = saved;
      resetEnvForTests();
    }
  });
});

describe('seed refusals', () => {
  it('refuses every deployment outside development, test and demo, and runs without demo mode nowhere, before touching the database', async () => {
    expect(seedRefusal({ NODE_ENV: 'production', TEMA_DEMO: '1' })).toMatch(/production/);
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEPLOYMENT: 'production', TEMA_DEMO: '1' })).toMatch(
      /production/,
    );
    // SEC-F02: staging and any unknown name are refused like production.
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEPLOYMENT: 'staging', TEMA_DEMO: '1' })).toMatch(
      /TEMA_DEPLOYMENT is staging/,
    );
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEPLOYMENT: 'qa', TEMA_DEMO: '1' })).toMatch(
      /TEMA_DEPLOYMENT is qa/,
    );
    // No deployment named: refused, never taken to be development (the test runner is the one exception).
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEMO: '1' })).toMatch(/TEMA_DEPLOYMENT is not set/);
    expect(seedRefusal({ TEMA_DEMO: '1' })).toMatch(/TEMA_DEPLOYMENT is not set/);
    expect(seedRefusal({ NODE_ENV: 'test', TEMA_DEMO: '1' })).toBeNull();
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEPLOYMENT: 'development', TEMA_DEMO: '0' })).toMatch(
      /TEMA_DEMO/,
    );
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEPLOYMENT: 'development' })).toMatch(/TEMA_DEMO/);
    expect(seedRefusal({ NODE_ENV: 'development', TEMA_DEPLOYMENT: 'demo', TEMA_DEMO: '1' })).toBeNull();

    const unreachable = {
      owner: 'postgres://nobody@127.0.0.1:1/none',
      app: 'postgres://nobody@127.0.0.1:1/none',
      auth: 'postgres://nobody@127.0.0.1:1/none',
      auditor: 'postgres://nobody@127.0.0.1:1/none',
      worker: 'postgres://nobody@127.0.0.1:1/none',
    };
    await expect(
      seedDemo({
        urls: unreachable,
        secret: SECRET,
        baseURL: BASE_URL,
        environment: { NODE_ENV: 'production', TEMA_DEMO: '1' },
      }),
    ).rejects.toBeInstanceOf(SeedRefusedError);
    await expect(
      seedDemo({
        urls: unreachable,
        secret: SECRET,
        baseURL: BASE_URL,
        environment: { ...DEMO_ENV, TEMA_DEMO: '0' },
      }),
    ).rejects.toBeInstanceOf(SeedRefusedError);
    await expect(
      seedDemo({
        urls: unreachable,
        secret: SECRET,
        baseURL: BASE_URL,
        environment: { ...DEMO_ENV, TEMA_DEMO_PASSWORD: 'short' },
      }),
    ).rejects.toBeInstanceOf(SeedRefusedError);
  });
});
