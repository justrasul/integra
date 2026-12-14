import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DRAFT_SETTINGS_V1, SETTING_KEYS } from '../src/modules/config';
import { type Db, sql } from '../src/platform/db';
import { addCompany, addPerson } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Settings read in SQL (docs/plans/stage-1.md §B, §B.5; migrations 20261213120000 and 20261213130000;
// DB, runs here). A stored v1 document is never rewritten: every key a later version adds reads as its
// safe default, so a v1 holding has AI off. AI switches come only from an approved holding-wide version;
// a company-level version cannot switch them on. All data is fictional.

let t: TestDatabase;
let holding = '';
let company = '';
let proposer = '';
let approver = '';

beforeAll(async () => {
  t = await createTestDatabase();
  holding = await addCompany(t, 'holding', null);
  company = await addCompany(t, 'co-a', holding);
  proposer = await addPerson(t, 'proposer', [{ role: 'protocol_office', companyId: holding }]);
  approver = await addPerson(t, 'approver', [{ role: 'top_executive', companyId: holding }]);
});
afterAll(async () => {
  await t?.close();
});

async function setting(db: Db, content: unknown, key: string): Promise<unknown> {
  const { rows } = await sql<{
    v: unknown;
  }>`select tema.setting(${JSON.stringify(content)}::jsonb, ${key}) as v`.execute(db);
  return rows[0]?.v;
}

interface Switches {
  config_version_id: string | null;
  ai_enabled: boolean;
  foreign_enabled: boolean;
  evals_live_enabled: boolean;
  machine_translation_enabled: boolean;
  tasks: Record<string, boolean>;
}

async function switches(db: Db = t.app): Promise<Switches> {
  const { rows } = await sql<Switches>`select * from tema.ai_switches()`.execute(db);
  if (!rows[0]) throw new Error('ai_switches returned no row');
  return rows[0];
}

const ALL_OFF = {
  ai_enabled: false,
  foreign_enabled: false,
  evals_live_enabled: false,
  machine_translation_enabled: false,
};

async function addVersion(
  content: Record<string, unknown>,
  opts: { companyId?: string | null; kind?: 'settings' | 'calendar'; approve?: boolean } = {},
): Promise<string> {
  const companyId = opts.companyId ?? null;
  const kind = opts.kind ?? 'settings';
  const { rows } = await sql<{ id: string }>`
    insert into tema.config_versions (kind, company_id, version, content, created_by)
    values (${kind}, ${companyId}::uuid,
            (select coalesce(max(version), 0) + 1 from tema.config_versions
              where kind = ${kind} and company_id is not distinct from ${companyId}::uuid),
            ${JSON.stringify(content)}::jsonb, ${proposer}::uuid)
    returning id`.execute(t.owner);
  const id = rows[0]?.id;
  if (!id) throw new Error('no version id');
  if (opts.approve) {
    await sql`insert into tema.config_approvals (config_version_id, approved_by) values (${id}::uuid, ${approver}::uuid)`.execute(
      t.owner,
    );
  }
  return id;
}

/** A v2-shaped document: the v1 draft plus the AI switches given. Fictional; nothing here is approved. */
function v2(ai: Record<string, unknown>, languages: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...DRAFT_SETTINGS_V1, schemaVersion: 2, ai, languages };
}

describe('tema.setting_keys and the code registry', () => {
  it('list the same keys, kinds, types and safe defaults', async () => {
    const { rows } = await sql<{ key: string; kind: string; value_type: string; safe_default: unknown }>`
      select key, kind, value_type, safe_default from tema.setting_keys() order by key`.execute(t.app);
    const code = [...SETTING_KEYS]
      .map((k) => ({
        key: k.key,
        kind: k.kind,
        value_type: k.valueType,
        safe_default: k.kind === 'required' ? null : k.safeDefault,
      }))
      .sort((a, b) => (a.key < b.key ? -1 : 1));
    expect(rows).toEqual(code);
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });
});

describe('tema.setting on a v1 document', () => {
  it('returns the stored v1 values', async () => {
    expect(await setting(t.app, DRAFT_SETTINGS_V1, 'schemaVersion')).toBe(1);
    expect(await setting(t.app, DRAFT_SETTINGS_V1, 'timeZone')).toBe(DRAFT_SETTINGS_V1.timeZone);
    expect(await setting(t.app, DRAFT_SETTINGS_V1, 'temaMeter.bands.flying')).toBe(
      DRAFT_SETTINGS_V1.temaMeter.bands.flying,
    );
    expect(await setting(t.app, DRAFT_SETTINGS_V1, 'intake.maxClarifyingQuestions')).toBe(
      DRAFT_SETTINGS_V1.intake.maxClarifyingQuestions,
    );
    expect(await setting(t.app, DRAFT_SETTINGS_V1, 'retention.audioDays')).toBeNull();
  });

  it('reads every key v1 lacks as its safe default, for the worker role too', async () => {
    for (const k of SETTING_KEYS) {
      const present = k.key
        .split('.')
        .reduce<unknown>(
          (o, part) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[part] : undefined),
          DRAFT_SETTINGS_V1,
        );
      if (present !== undefined) continue;
      const value = await setting(t.worker, DRAFT_SETTINGS_V1, k.key);
      expect(value, k.key).toEqual(k.kind === 'required' ? null : k.safeDefault);
    }
    expect(await setting(t.worker, DRAFT_SETTINGS_V1, 'ai.enabled')).toBe(false);
    expect(await setting(t.worker, DRAFT_SETTINGS_V1, 'languages.requireHumanCanonicalSummary')).toBe(true);
    expect(await setting(t.worker, DRAFT_SETTINGS_V1, 'documents.ocrMinCharsPerPage')).toBe(1);
    expect(await setting(t.worker, DRAFT_SETTINGS_V1, 'temaMeter.runs')).toBeNull();
  });

  it('refuses an unknown key and a value of the wrong type (fail closed)', async () => {
    await expect(setting(t.app, DRAFT_SETTINGS_V1, 'ai.unknownSwitch')).rejects.toMatchObject({
      code: '22023',
    });
    await expect(setting(t.app, { ai: { enabled: 'yes' } }, 'ai.enabled')).rejects.toMatchObject({
      code: '22023',
    });
    await expect(
      setting(t.app, { intake: { maxFileBytes: -1 } }, 'intake.maxFileBytes'),
    ).rejects.toMatchObject({
      code: '22023',
    });
    await expect(
      setting(t.app, { intake: { maxFileBytes: 1.5 } }, 'intake.maxFileBytes'),
    ).rejects.toMatchObject({
      code: '22023',
    });
    await expect(
      setting(t.app, { retention: { audioDays: 0 } }, 'retention.audioDays'),
    ).rejects.toMatchObject({
      code: '22023',
    });
    expect(await setting(t.app, { retention: { audioDays: 30 } }, 'retention.audioDays')).toBe(30);
  });
});

describe('tema.ai_switches', () => {
  it('is all off with no approved version, and with an approved v1 holding version', async () => {
    const none = await switches();
    expect(none).toMatchObject({ config_version_id: null, ...ALL_OFF });
    expect(Object.values(none.tasks)).toEqual(Array(8).fill(false));

    const first = await addVersion({ ...DRAFT_SETTINGS_V1 }, { approve: true });
    const approvedV1 = await switches(t.worker);
    expect(approvedV1).toMatchObject({ config_version_id: first, ...ALL_OFF });
    expect(Object.values(approvedV1.tasks).every((v) => v === false)).toBe(true);
    // effective_settings still returns that v1 document, unchanged.
    const { rows } = await sql<{ id: string; content: unknown }>`
      select config_version_id as id, content from tema.effective_settings(${company}::uuid)`.execute(t.app);
    expect(rows[0]).toEqual({ id: first, content: DRAFT_SETTINGS_V1 });
  });

  it('ignores an unapproved v2 that switches AI on', async () => {
    const before = await switches();
    await addVersion(
      v2({
        enabled: true,
        foreignPath: { enabled: true },
        tasks: { cardExtraction: { enabled: true } },
      }),
    );
    expect(await switches()).toEqual(before);
  });

  it('takes an approved holding v2, with every switch subject to ai.enabled', async () => {
    const id = await addVersion(
      v2(
        { enabled: true, tasks: { cardExtraction: { enabled: true }, stt: { enabled: false } } },
        {
          machineTranslation: { enabled: true },
        },
      ),
      { approve: true },
    );
    const on = await switches();
    expect(on).toMatchObject({
      config_version_id: id,
      ai_enabled: true,
      foreign_enabled: false,
      evals_live_enabled: false,
      machine_translation_enabled: true,
    });
    expect(on.tasks.cardExtraction).toBe(true);
    expect(on.tasks.stt).toBe(false);
    expect(on.tasks.embedding).toBe(false);

    const off = await addVersion(
      v2({ enabled: false, foreignPath: { enabled: true }, tasks: { cardExtraction: { enabled: true } } }),
      { approve: true },
    );
    const masked = await switches();
    expect(masked).toMatchObject({ config_version_id: off, ...ALL_OFF });
    expect(Object.values(masked.tasks).every((v) => v === false)).toBe(true);
  });

  it('reads the foreign path as off, whatever an approved holding version stores, until slice 1.7 (review of slice 1.1)', async () => {
    // Written and approved straight in the database, past the config module's refusal
    // (errors.config.foreign_path_locked): a script, the owner role or an older release.
    const id = await addVersion(
      v2({ enabled: true, foreignPath: { enabled: true }, tasks: { cardExtraction: { enabled: true } } }),
      { approve: true },
    );
    for (const db of [t.app, t.worker, t.auditor]) {
      const on = await switches(db);
      expect(on).toMatchObject({ config_version_id: id, ai_enabled: true, foreign_enabled: false });
      expect(on.tasks.cardExtraction).toBe(true);
    }
    const { rows } = await sql<{ open: boolean }>`select tema.foreign_path_gate_open() as open`.execute(
      t.app,
    );
    expect(rows[0]?.open).toBe(false);
    // Back to everything off for the cases below.
    await addVersion(v2({ enabled: false }), { approve: true });
  });
});

describe('trigger tema.config_versions_holding_only', () => {
  it('refuses a company-level version that switches on any holding-only key', async () => {
    const cases: Record<string, unknown>[] = [
      v2({ enabled: true }),
      v2({ foreignPath: { enabled: true } }),
      v2({ evals: { liveEnabled: true } }),
      v2({}, { machineTranslation: { enabled: true } }),
    ];
    for (const content of cases) {
      await expect(
        addVersion(content, { companyId: company }),
        JSON.stringify(content),
      ).rejects.toMatchObject({
        code: '23514',
      });
    }
  });

  it('accepts a company-level version with those keys off, and it never reaches ai_switches', async () => {
    const before = await switches();
    await addVersion(v2({ enabled: false, tasks: { ocr: { enabled: true } } }), {
      companyId: company,
      approve: true,
    });
    expect(await switches()).toEqual(before);
  });

  it('refuses a settings version whose switch has the wrong type, holding-wide too', async () => {
    await expect(addVersion(v2({ enabled: 'yes' }))).rejects.toMatchObject({ code: '22023' });
  });
});

describe('config_versions kind calendar', () => {
  it('is accepted and changes neither effective_settings nor ai_switches', async () => {
    const before = await switches();
    const { rows: settingsBefore } = await sql<{ id: string }>`
      select config_version_id as id from tema.effective_settings(null)`.execute(t.app);
    await addVersion({ holidays: [], workingDays: [] }, { kind: 'calendar', approve: true });
    expect(await switches()).toEqual(before);
    const { rows: settingsAfter } = await sql<{
      id: string;
    }>`select config_version_id as id from tema.effective_settings(null)`.execute(t.app);
    expect(settingsAfter).toEqual(settingsBefore);
    await expect(addVersion({}, { kind: 'other' as 'calendar' })).rejects.toMatchObject({ code: '23514' });
  });
});
