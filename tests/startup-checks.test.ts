import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { consentDraftNotices, consentReviewState } from '../src/modules/access/consent-review';
import {
  consentTextVersion,
  parseConsentTextVersion,
  reviewStateOf,
} from '../src/modules/access/consent-text';
import { ACCESS_DEFAULTS } from '../src/modules/access/settings';
import { sql } from '../src/platform/db';
import { resetEnvForTests } from '../src/platform/env';
import { logger } from '../src/platform/logger';
import {
  compareVersions,
  enforceStartup,
  evaluateStartup,
  OFFICE_SUITE_FLOOR,
  type PilotFacts,
  parseOfficeSuiteVersion,
  type StartupInput,
  StartupRefusedError,
} from '../src/platform/startup-checks';
import { readPilotFacts, runStartupChecks } from '../src/startup-facts';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Start-up refusals (docs/plans/stage-1.md §D.2). Unit part: each refusal on its own, and a production
// start that passes when every fact is in order. DB part (runs here): the pilot facts as a freshly
// migrated database gives them, and the web start-up hook stopping the process on a refusal.

const REAL_ADAPTERS = {
  OBJECT_STORE_ADAPTER: 's3',
  ANTIVIRUS_ADAPTER: 'clamd',
  SANDBOX_ADAPTER: 'spool',
  STT_ADAPTER: 'sandbox',
  EMBEDDER_ADAPTER: 'sandbox',
  OBJECT_STORE_IN_COUNTRY: 'attested',
};

const READY: PilotFacts = {
  consentTextVersion: 'v3',
  databaseConsentTextVersion: 'v3',
  consentTextIsDraft: false,
  consentWordingApproved: true,
  unreviewedConsentLocales: [],
  retentionAudioDays: 30,
  dsrResponseDays: 10,
  foreignPathEnabled: false,
  foreignTasksWithoutEvalGate: [],
  databaseEncoding: 'UTF8',
};

function production(over: Partial<StartupInput> = {}, pilot: Partial<PilotFacts> = {}): StartupInput {
  return {
    process: 'worker',
    deployment: 'production',
    env: REAL_ADAPTERS,
    officeSuiteVersion: 'LibreOffice 26.8.3.1 10(Build:1)',
    pilot: { ...READY, ...pilot },
    ...over,
  };
}

function codes(input: StartupInput, level: 'refuse' | 'warn' = 'refuse'): string[] {
  return evaluateStartup(input)
    .findings.filter((f) => f.level === level)
    .map((f) => f.code);
}

describe('production start-up', () => {
  it('passes when every fact is in order (all values here are test values, not proposals)', () => {
    expect(evaluateStartup(production()).findings).toEqual([]);
  });

  it('refuses a test double (fake, fixed, replay) or the file-system store', () => {
    for (const [variable, value] of [
      ['ANTIVIRUS_ADAPTER', 'fake'],
      ['STT_ADAPTER', 'fixed'],
      ['LLM_ADAPTER', 'replay'],
      ['OBJECT_STORE_ADAPTER', 'fs'],
    ] as const) {
      expect(codes(production({ env: { ...REAL_ADAPTERS, [variable]: value } }))).toEqual([
        'test_double_refused',
      ]);
    }
  });

  it('refuses a missing adapter variable', () => {
    const { ANTIVIRUS_ADAPTER: _omitted, ...rest } = REAL_ADAPTERS;
    expect(codes(production({ env: rest }))).toEqual(['adapter_not_configured']);
  });

  it('refuses an object store that is not attested as in-country', () => {
    for (const value of [undefined, '', 'yes', 'local-dev']) {
      expect(codes(production({ env: { ...REAL_ADAPTERS, OBJECT_STORE_IN_COUNTRY: value } }))).toEqual([
        'object_store_not_attested',
      ]);
    }
  });

  it('refuses an office suite below the floor, or one whose version is unknown', () => {
    expect(codes(production({ officeSuiteVersion: 'LibreOffice 24.2.7.2 420(Build:2)' }))).toEqual([
      'office_suite_below_floor',
    ]);
    expect(codes(production({ officeSuiteVersion: 'LibreOffice 26.8.2.9' }))).toEqual([
      'office_suite_below_floor',
    ]);
    expect(codes(production({ officeSuiteVersion: null }))).toEqual(['office_suite_unknown']);
    expect(codes(production({ officeSuiteVersion: 'no version here' }))).toEqual(['office_suite_unknown']);
    expect(codes(production({ officeSuiteVersion: 'LibreOffice 26.8.3' }))).toEqual([]);
    expect(codes(production({ officeSuiteVersion: 'LibreOffice 27.2.0.1' }))).toEqual([]);
    // A process that converts nothing has no office-suite fact.
    expect(codes(production({ process: 'web', officeSuiteVersion: undefined }))).toEqual([]);
  });

  it('refuses when the build records another consent text version than the database accepts', () => {
    expect(codes(production({}, { databaseConsentTextVersion: 'v2' }))).toEqual(['consent_version_mismatch']);
    expect(codes(production({}, { databaseConsentTextVersion: null }))).toEqual(['consent_version_mismatch']);
    // Outside the pilot checks (development, test, demo) the fact is not read.
    expect(
      codes(production({ deployment: 'development', env: {} }, { databaseConsentTextVersion: 'v2' })),
    ).not.toContain('consent_version_mismatch');
  });

  it('refuses a draft consent text, unapproved wording and unreviewed locales', () => {
    expect(codes(production({}, { consentTextIsDraft: true }))).toEqual(['consent_text_draft']);
    expect(codes(production({}, { consentWordingApproved: false }))).toEqual(['consent_wording_unapproved']);
    expect(codes(production({}, { unreviewedConsentLocales: ['kk'] }))).toEqual(['consent_text_unreviewed']);
  });

  it('refuses production with a machine_draft locale or unapproved wording in the version file (slice 1.2)', () => {
    const entry = consentTextVersion('test-1', {
      en: { 'consent.v3.title': 'Consent' },
      ru: { 'consent.v3.title': 'Согласие' },
    });
    const reviewed = {
      status: 'human_reviewed' as const,
      reviewerRole: 'native-speaker reviewer',
      date: '2026-12-14',
    };
    const facts = (e: typeof entry): Partial<PilotFacts> => {
      const state = reviewStateOf(e, ['en', 'ru']);
      return {
        consentTextIsDraft: state.placeholders.length > 0,
        consentWordingApproved: state.wordingApproved,
        unreviewedConsentLocales: state.unreviewedLocales,
      };
    };
    // A fresh file: every locale machine_draft, legal review pending.
    expect(codes(production({}, facts(entry)))).toEqual([
      'consent_wording_unapproved',
      'consent_text_unreviewed',
    ]);
    // Approved wording, Russian still machine_draft.
    const partly = parseConsentTextVersion({
      ...entry,
      review: {
        legal: { status: 'approved', reviewerRole: 'holding lawyer', date: '2026-12-14' },
        locales: {
          en: { consent: reviewed, aiNotice: reviewed },
          ru: { consent: reviewed, aiNotice: { status: 'machine_draft', reviewerRole: null, date: null } },
        },
      },
    });
    expect(codes(production({}, facts(partly)))).toEqual(['consent_text_unreviewed']);
    expect(reviewStateOf(partly, ['en', 'ru']).unreviewedLocales).toEqual(['ru']);
    // Everything reviewed and approved: passes.
    const done = parseConsentTextVersion({
      ...partly,
      review: {
        ...partly.review,
        locales: {
          en: { consent: reviewed, aiNotice: reviewed },
          ru: { consent: reviewed, aiNotice: reviewed },
        },
      },
    });
    expect(codes(production({}, facts(done)))).toEqual([]);
    // A file without review records (versions before 3) counts as unreviewed and unapproved.
    const { review: _review, ...old } = done;
    expect(reviewStateOf(old, ['en']).wordingApproved).toBe(false);
    expect(reviewStateOf(old, ['en']).unreviewedLocales).toEqual(['en']);
    // A human_reviewed record must name the role and the date.
    expect(() =>
      parseConsentTextVersion({
        ...done,
        review: { ...done.review, legal: { status: 'approved', reviewerRole: null, date: null } },
      }),
    ).toThrow();
  });

  it('development, test and demo pass and expose the draft state for the banners instead', () => {
    for (const deployment of ['development', 'test', 'demo'] as const) {
      const input = {
        process: 'web' as const,
        deployment,
        env: {},
        pilot: { ...READY, consentWordingApproved: false },
      };
      expect(codes(input)).toEqual([]);
    }
    // The build's own version file: draft wording everywhere, draft translation in Russian and Kazakh.
    expect(consentDraftNotices('en')).toEqual(['consent.draftWording']);
    expect(consentDraftNotices('ru')).toEqual(['consent.draftWording', 'consent.draftTranslation']);
    expect(consentDraftNotices('kk')).toEqual(['consent.draftWording', 'consent.draftTranslation']);
    expect(consentDraftNotices('en-XA')).toEqual(['consent.draftWording', 'consent.draftTranslation']);
    const state = consentReviewState();
    expect(state.version).toBe(ACCESS_DEFAULTS.consentTextVersion);
    expect(state.wordingApproved).toBe(false);
    expect(state.placeholders.length).toBeGreaterThan(0);
  });

  it('refuses a database that is not UTF-8 (slice 1.3 review: SQL_ASCII stores bytes, not characters)', () => {
    expect(codes(production({}, { databaseEncoding: 'SQL_ASCII' }))).toEqual(['database_not_utf8']);
    expect(codes(production({}, { databaseEncoding: 'UTF8' }))).toEqual([]);
  });

  it('refuses unset retention.audioDays and dataSubjectRequests.responseDays', () => {
    expect(codes(production({}, { retentionAudioDays: null }))).toEqual(['retention_audio_days_unset']);
    expect(codes(production({}, { dsrResponseDays: null }))).toEqual(['dsr_response_days_unset']);
  });

  it('refuses the foreign path without an accepted eval report, and allows it off', () => {
    expect(
      codes(production({}, { foreignPathEnabled: true, foreignTasksWithoutEvalGate: ['cardExtraction'] })),
    ).toEqual(['foreign_path_without_eval_gate']);
    expect(codes(production({}, { foreignPathEnabled: false, foreignTasksWithoutEvalGate: ['x'] }))).toEqual(
      [],
    );
    expect(codes(production({}, { foreignPathEnabled: true, foreignTasksWithoutEvalGate: [] }))).toEqual([]);
  });

  it('refuses when the pilot facts could not be read', () => {
    expect(codes(production({ pilot: null }))).toEqual(['pilot_facts_unavailable']);
    expect(codes(production({ pilot: undefined }))).toEqual(['pilot_facts_unavailable']);
  });
});

describe('other deployments', () => {
  it('development, test and demo only warn about the office suite, and check no pilot blocker', () => {
    for (const deployment of ['development', 'test', 'demo'] as const) {
      const input: StartupInput = {
        process: 'worker',
        deployment,
        env: { ...REAL_ADAPTERS, OBJECT_STORE_IN_COUNTRY: undefined },
        officeSuiteVersion: 'LibreOffice 24.2.7.2 420(Build:2)',
      };
      expect(codes(input)).toEqual([]);
      expect(codes(input, 'warn')).toEqual(['office_suite_below_floor']);
    }
  });

  it('staging refuses the test doubles as production does', () => {
    expect(
      codes({
        process: 'web',
        deployment: 'staging',
        env: { ...REAL_ADAPTERS, STT_ADAPTER: 'fixed' },
        pilot: READY,
      }),
    ).toEqual(['test_double_refused']);
  });

  it('staging checks every pilot blocker as production does: it may hold real data (allow-list, SEC-F02)', () => {
    const input: StartupInput = {
      process: 'worker',
      deployment: 'staging',
      env: { ...REAL_ADAPTERS, OBJECT_STORE_IN_COUNTRY: undefined },
      officeSuiteVersion: 'LibreOffice 24.2.7.2 420(Build:2)',
    };
    expect(codes(input)).toEqual([
      'object_store_not_attested',
      'office_suite_below_floor',
      'pilot_facts_unavailable',
    ]);
    expect(
      codes({ ...input, pilot: { ...READY, consentTextIsDraft: true, retentionAudioDays: null } }),
    ).toEqual([
      'object_store_not_attested',
      'office_suite_below_floor',
      'consent_text_draft',
      'retention_audio_days_unset',
    ]);
    expect(evaluateStartup(production({ deployment: 'staging' })).findings).toEqual([]);
  });
});

describe('version helpers', () => {
  it('parse and compare dotted versions', () => {
    expect(parseOfficeSuiteVersion('LibreOffice 24.2.7.2 420(Build:2)')).toEqual([24, 2, 7, 2]);
    expect(parseOfficeSuiteVersion(OFFICE_SUITE_FLOOR)).toEqual([26, 8, 3]);
    expect(compareVersions([26, 8, 3], [26, 8, 3, 0])).toBe(0);
    expect(compareVersions([26, 8, 2, 9], [26, 8, 3])).toBe(-1);
    expect(compareVersions([26, 10], [26, 8, 3])).toBe(1);
  });
});

describe('enforceStartup', () => {
  it('logs warnings, then one fatal line and a StartupRefusedError on a refusal', () => {
    const log = { warn: vi.fn(), fatal: vi.fn() };
    const result = evaluateStartup(production({ officeSuiteVersion: null }, { retentionAudioDays: null }));
    expect(() => enforceStartup(result, log as never)).toThrow(StartupRefusedError);
    expect(log.fatal).toHaveBeenCalledTimes(1);
    expect(log.fatal.mock.calls[0]?.[0]).toEqual({
      checks: ['office_suite_unknown', 'retention_audio_days_unset'],
    });
  });

  it('returns the adapters when nothing refuses', () => {
    const log = { warn: vi.fn(), fatal: vi.fn() };
    const adapters = enforceStartup(
      evaluateStartup({ process: 'worker', deployment: 'development', env: {}, officeSuiteVersion: '24.2' }),
      log as never,
    );
    expect(adapters.sandbox).toBe('fake');
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.fatal).not.toHaveBeenCalled();
  });
});

describe('with the database (runs here)', () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('reads the pilot facts of a fresh database: every Stage 1 blocker is still open', async () => {
    const facts = await readPilotFacts(t.app);
    expect(facts.consentTextIsDraft).toBe(true);
    expect(facts.consentWordingApproved).toBe(false);
    expect(facts.unreviewedConsentLocales).toEqual(['en', 'kk', 'ru']);
    expect(facts.retentionAudioDays).toBeNull();
    expect(facts.dsrResponseDays).toBeNull();
    expect(facts.foreignPathEnabled).toBe(false);
    // The build and its migrations agree on the consent text version (review of slice 1.2).
    expect(facts.databaseConsentTextVersion).toBe(ACCESS_DEFAULTS.consentTextVersion);
    expect(facts.consentTextVersion).toBe(ACCESS_DEFAULTS.consentTextVersion);
    // Every test database is created UTF-8 (createDatabase; slice 1.3 review).
    expect(facts.databaseEncoding).toBe('UTF8');
  });

  it('refuses a production start of this build, naming each open blocker', async () => {
    const log = { warn: vi.fn(), fatal: vi.fn() };
    await expect(
      runStartupChecks({
        process: 'worker',
        deployment: 'production',
        log,
        db: () => t.app,
        env: REAL_ADAPTERS,
      }),
    ).rejects.toThrow(StartupRefusedError);
    expect(log.fatal.mock.calls[0]?.[0]).toEqual({
      checks: [
        'office_suite_unknown',
        'consent_text_draft',
        'consent_wording_unapproved',
        'consent_text_unreviewed',
        'retention_audio_days_unset',
        'dsr_response_days_unset',
      ],
    });
  });

  it('refuses when the database cannot be read, and reads nothing outside production', async () => {
    const log = { warn: vi.fn(), fatal: vi.fn() };
    const broken = () => {
      throw new Error('database unreachable');
    };
    await expect(
      runStartupChecks({ process: 'web', deployment: 'production', log, db: broken, env: REAL_ADAPTERS }),
    ).rejects.toThrow(/pilot_facts_unavailable/);
    await expect(
      runStartupChecks({
        process: 'web',
        deployment: 'test',
        log: { warn: vi.fn(), fatal: vi.fn() },
        db: broken,
        env: {},
      }),
    ).resolves.toMatchObject({ objectStore: 'fs' });
  });

  it('reads the local office suite only for the process runner', async () => {
    const probe = vi.fn(() => 'LibreOffice 24.2.7.2');
    const log = { warn: vi.fn(), fatal: vi.fn() };
    await runStartupChecks({
      process: 'worker',
      deployment: 'development',
      log,
      db: () => t.app,
      env: { SANDBOX_ADAPTER: 'process' },
      officeSuiteVersion: probe,
    });
    expect(probe).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[0]).toEqual({ check: 'office_suite_below_floor' });
    await runStartupChecks({
      process: 'web',
      deployment: 'development',
      log,
      db: () => t.app,
      env: { SANDBOX_ADAPTER: 'process' },
      officeSuiteVersion: probe,
    });
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('takes the retention and response periods from approved settings only', async () => {
    // An unapproved holding-wide draft with both periods set (test values, not proposals): the
    // settings in force fall back to it, the pilot facts do not.
    const { DRAFT_SETTINGS_V2 } = await import('../src/modules/config');
    const draft = structuredClone(DRAFT_SETTINGS_V2) as unknown as {
      retention: { audioDays: number | null };
      dataSubjectRequests: { responseDays: number | null };
    };
    draft.retention.audioDays = 30;
    draft.dataSubjectRequests.responseDays = 10;
    await sql`insert into tema.config_versions (kind, company_id, version, content)
      values ('settings', null,
              (select coalesce(max(version), 0) + 1 from tema.config_versions where kind = 'settings' and company_id is null),
              ${JSON.stringify(draft)}::jsonb)`.execute(t.owner);
    // The settings in force are this draft (no approved version exists)...
    const inForce = await sql<{ days: unknown; approved: boolean }>`
      select tema.setting(s.content, 'dataSubjectRequests.responseDays') as days, s.approved
        from tema.effective_settings(null) s`.execute(t.app);
    expect(inForce.rows).toEqual([{ days: 10, approved: false }]);
    // ...and the pilot facts ignore it.
    const facts = await readPilotFacts(t.app);
    expect(facts.retentionAudioDays).toBeNull();
    expect(facts.dsrResponseDays).toBeNull();
  });
});

describe('web start-up hook (src/instrumentation.ts)', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    resetEnvForTests();
    vi.restoreAllMocks();
  });

  it('stops the process with exit code 1 when a start-up check refuses', async () => {
    process.env.NEXT_RUNTIME = 'nodejs';
    process.env.TEMA_DEPLOYMENT = 'staging';
    process.env.TEMA_DEMO = '0';
    // A staging environment passes the environment check only with its own secrets (SEC-F06, SEC-F11),
    // so the committed development passwords are replaced; the pilot facts then cannot be read either.
    for (const name of Object.keys(process.env).filter((k) => /^DATABASE_\w+_URL$/.test(k))) {
      const url = new URL(process.env[name] ?? '');
      url.password = `strong-${name.toLowerCase()}-0123456789`;
      process.env[name] = url.toString();
    }
    process.env.AUTH_SECRET = 'a-session-secret-that-is-not-committed-anywhere-0123';
    process.env.NEXT_SERVER_ACTIONS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    process.env.AUTH_IP_HEADER = 'x-real-ip';
    process.env.STT_ADAPTER = 'fixed';
    delete process.env.TEMA_COBRAND_DIR;
    resetEnvForTests();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const fatal = vi.spyOn(logger, 'fatal').mockImplementation(() => undefined);
    const child = vi
      .spyOn(logger, 'child')
      .mockReturnValue(logger as unknown as ReturnType<typeof logger.child>);
    const { register } = await import('../src/instrumentation');
    await register();
    expect(child).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    expect(fatal).toHaveBeenCalledTimes(1);
    expect(String(fatal.mock.calls[0]?.[1])).toMatch(/^start-up refused: .*STT_ADAPTER=fixed/);
  });
});
