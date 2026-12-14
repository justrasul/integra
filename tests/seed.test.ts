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
  DemoModeError,
  demoAccounts,
  demoPassword,
  isDemo,
} from '../src/modules/demo';
import {
  cookieHeaders,
  formatSeedSummary,
  SeedRefusedError,
  SeedStateError,
  type SeedSummary,
  seedDemo,
  seedRefusal,
} from '../src/modules/demo/seed';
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
      rejectionReasons: 6,
      settingsVersions: 1,
      calendarVersions: 1,
      users: 8,
      staff: 7,
      authors: 1,
      memberships: 8,
      accessCodes: 2,
      openAccessCodes: 1,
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
      // Root company, settings v1, first protocol-office membership, completion marker.
      'system.seeded': 4,
      // 5 companies, 9 business lines, 9 departments, 9 stages, 6 deadlines, 6 rejection reasons.
      'dictionary.created': 44,
      // Two default curators and a department head.
      'dictionary.updated': 3,
      'user.created': 8,
      'membership.granted': 7,
      'auth.two_factor_enabled': 7,
      'access_code.issued': 2,
      'access_code.redeemed': 1,
      'consent.recorded': 2,
      // The fictional work calendar, proposed by the protocol office.
      'config.proposed': 1,
    });
    const bySystem = await t.owner
      .selectFrom('audit.entries')
      .select(['action', 'subject_type'])
      .where('actor_role', '=', 'system')
      .execute();
    expect(new Set(bySystem.map((e) => e.action))).toEqual(new Set(['system.seeded', 'user.created']));
    const withAddress = await sql<{ n: number }>`
      select count(*)::int as n from audit.entries where body like '%@%'`.execute(t.owner);
    expect(withAddress.rows[0]?.n).toBe(0);
  });

  it('starts every dictionary row with its revision and keeps settings v1 and the calendar as unapproved drafts', async () => {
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
    expect(settings).toHaveLength(1);
    expect(settings[0]).toMatchObject({ version: 1, company_id: null, created_by: null });
    expect(settings[0]?.note).toContain('draft — to be approved');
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
    const approvals = await t.owner.selectFrom('tema.config_approvals').select('id').execute();
    expect(approvals).toHaveLength(0);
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
    expect(seen.codes).toHaveLength(2);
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
