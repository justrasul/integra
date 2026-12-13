import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Actor } from '../src/modules/access/types';
import {
  AI_TASK_CODES,
  approveSettings,
  DRAFT_SETTINGS_V1,
  DRAFT_SETTINGS_V2,
  getAiSwitches,
  getEffectiveSettings,
  proposalFrom,
  proposeSettings,
  type ReadableSettings,
  SETTING_KEYS,
  type SettingsV1,
  settingsV2Schema,
  upgradeSettings,
} from '../src/modules/config';
import { type Db, sql } from '../src/platform/db';
import { actorFor, addCompany, addPerson } from './config-fixtures';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Settings schema version 2 (docs/plans/stage-1.md slice 1.1, §B.5). A stored version 1 document is
// read as version 2 in memory with the safe defaults, never the draft values; reading it twice gives the
// same result; the stored row is never written. The code's safe defaults equal tema.setting()'s.
// Unit tests first, then the database part (runs here). All data is fictional.

/** Keys of the code registry that schema version 2 does not have yet: later slices add them. */
const SET_IN_LATER_SLICES = [
  'intake.maxFileBytes',
  'intake.maxFilesPerSubmission',
  'intake.uploadTokenMinutes',
  'limits.openSubmissionsPerAuthor',
  'limits.uploadsPerAuthorPerDay',
  'limits.bytesPerAuthorPerDay',
  'temaMeter.confidence.agreementWeight',
  'temaMeter.confidence.coverageWeight',
  'temaMeter.confidence.quoteWeight',
  'duplicates.trigramWeight',
  'duplicates.textWeight',
  'duplicates.vectorWeight',
  'duplicates.structuredWeight',
  'duplicates.showThreshold',
];

function at(doc: unknown, key: string): unknown {
  let node = doc;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

describe('upgradeSettings (unit)', () => {
  const v1 = deepFreeze(structuredClone(DRAFT_SETTINGS_V1));
  const upgraded = upgradeSettings(v1);

  it('gives every key with a safe default exactly that default, never the draft value', () => {
    for (const k of SETTING_KEYS) {
      if (k.kind === 'required' || SET_IN_LATER_SLICES.includes(k.key)) continue;
      const fromV1 = at(DRAFT_SETTINGS_V1, k.key);
      // A key version 1 already had keeps its value; every new key reads as its safe default.
      expect(at(upgraded, k.key), k.key).toEqual(fromV1 === undefined ? k.safeDefault : fromV1);
    }
    expect(upgraded.ai.enabled).toBe(false);
    for (const code of AI_TASK_CODES) {
      // The draft has the task switches on; the safe default is off.
      expect(DRAFT_SETTINGS_V2.ai.tasks[code].enabled).toBe(true);
      expect(upgraded.ai.tasks[code].enabled).toBe(false);
    }
    expect(upgraded.intake.maxAudioSeconds).toBe(0);
    expect(DRAFT_SETTINGS_V2.intake.maxAudioSeconds).toBe(180);
    expect(upgraded.languages.requireHumanCanonicalSummary).toBe(true);
    expect(upgraded.documents.ocrMinCharsPerPage).toBe(1);
  });

  it('leaves keys with no safe default missing, so a reader that needs one refuses', () => {
    const missing = SETTING_KEYS.filter((k) => at(upgraded, k.key) === undefined).map((k) => k.key);
    expect(missing.sort()).toEqual(
      [
        ...SET_IN_LATER_SLICES,
        'temaMeter.runs',
        'temaMeter.minValidRuns',
        'temaMeter.rubricVersion',
        'temaMeter.trackRecordNeutralLevel',
        'languages.contentLocales',
      ].sort(),
    );
    expect(settingsV2Schema.safeParse(upgraded).success).toBe(false);
  });

  it('keeps every value the version 1 document had and changes nothing in it', () => {
    expect(upgraded).toMatchObject({
      schemaVersion: 2,
      timeZone: v1.timeZone,
      defaultLocale: v1.defaultLocale,
      twoKeyRule: v1.twoKeyRule,
      quietHours: v1.quietHours,
      accessCodes: v1.accessCodes,
      deadlines: v1.deadlines,
      temaMeter: v1.temaMeter,
      intake: { maxClarifyingQuestions: v1.intake.maxClarifyingQuestions },
      retention: { audioDays: v1.retention.audioDays },
    });
    // The input is frozen: had upgradeSettings written to it, the call above would have thrown.
    expect(v1).toEqual(DRAFT_SETTINGS_V1);
    // The result shares nothing with the input.
    upgraded.twoKeyRule.currency = 'EUR';
    expect(v1.twoKeyRule.currency).toBe('USD');
    upgraded.twoKeyRule.currency = v1.twoKeyRule.currency;
  });

  it('is idempotent, and returns a version 2 document unchanged as a copy', () => {
    expect(upgradeSettings(upgradeSettings(v1))).toEqual(upgraded);
    const v2 = deepFreeze(structuredClone(DRAFT_SETTINGS_V2));
    const read: ReadableSettings = upgradeSettings(v2);
    expect(read).toEqual(DRAFT_SETTINGS_V2);
    expect(read).not.toBe(v2);
    expect(upgradeSettings(read)).toEqual(read);
  });

  it('keeps a value a person set in version 1 (audio retention)', () => {
    const set: SettingsV1 = { ...structuredClone(DRAFT_SETTINGS_V1), retention: { audioDays: 30 } };
    expect(upgradeSettings(set).retention).toEqual({
      audioDays: 30,
      transcriptDays: null,
      derivedTextDays: null,
      abandonedSubmissionDays: null,
    });
  });
});

describe('proposalFrom (unit)', () => {
  it('starts a version 2 proposal from a version 1 document: its own values plus the draft values', () => {
    const v1: SettingsV1 = {
      ...structuredClone(DRAFT_SETTINGS_V1),
      timeZone: 'Asia/Aqtobe',
      retention: { audioDays: 45 },
    };
    v1.temaMeter.bands = { flying: 80, workable: 55, raw: 30 };
    const proposal = proposalFrom(v1);
    expect(settingsV2Schema.parse(proposal)).toEqual(proposal);
    expect(proposal.timeZone).toBe('Asia/Aqtobe');
    expect(proposal.temaMeter.bands).toEqual({ flying: 80, workable: 55, raw: 30 });
    expect(proposal.temaMeter.runs).toBe(DRAFT_SETTINGS_V2.temaMeter.runs);
    expect(proposal.retention).toEqual({ ...DRAFT_SETTINGS_V2.retention, audioDays: 45 });
    expect(proposal.ai).toEqual(DRAFT_SETTINGS_V2.ai);
    expect(proposal.ai.foreignPath.enabled).toBe(false);
  });

  it('proposes a version 2 document as it is', () => {
    const doc = structuredClone(DRAFT_SETTINGS_V2);
    doc.intake.maxAudioSeconds = 120;
    expect(proposalFrom(doc)).toEqual(doc);
    expect(proposalFrom(doc)).not.toBe(doc);
  });
});

describe('stored version 1 rows (DB)', () => {
  let t: TestDatabase;
  let office: Actor;
  let topExec: Actor;
  let v1Row = '';
  let companyA = '';

  beforeAll(async () => {
    t = await createTestDatabase();
    const holding = await addCompany(t, 'holding', null);
    companyA = await addCompany(t, 'co-a', holding);
    const grants = {
      office: [{ role: 'protocol_office' as const, companyId: holding }],
      topExec: [{ role: 'top_executive' as const, companyId: holding }],
    };
    office = await actorFor(t, await addPerson(t, 'office', grants.office), grants.office);
    topExec = await actorFor(t, await addPerson(t, 'top-exec', grants.topExec), grants.topExec);
    const row = await t.owner
      .insertInto('tema.config_versions')
      .values({
        kind: 'settings',
        company_id: null,
        version: 1,
        content: JSON.stringify(DRAFT_SETTINGS_V1),
        note: 'stored before schema version 2',
        created_by: null,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    v1Row = row.id;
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

  async function storedRow() {
    const { rows } = await sql<{ content: string; xmin: string }>`
      select content::text as content, xmin::text as xmin from tema.config_versions where id = ${v1Row}::uuid`.execute(
      t.owner,
    );
    return rows[0];
  }

  it('reads every key of the upgraded document in SQL as the database reads the version 1 document', async () => {
    const upgraded = upgradeSettings(DRAFT_SETTINGS_V1);
    for (const k of SETTING_KEYS) {
      if (k.key === 'schemaVersion') continue;
      expect(await setting(t.app, upgraded, k.key), k.key).toEqual(
        await setting(t.app, DRAFT_SETTINGS_V1, k.key),
      );
    }
    // The draft of version 2 passes every SQL type check too.
    for (const k of SETTING_KEYS) await setting(t.worker, DRAFT_SETTINGS_V2, k.key);
  });

  it('serves the stored version 1 row read as version 2, and never writes it', async () => {
    const before = await storedRow();
    const effective = await getEffectiveSettings(t.app);
    expect(effective).toMatchObject({ versionId: v1Row, version: 1, status: 'draft' });
    expect(effective.stored).toEqual(DRAFT_SETTINGS_V1);
    expect(effective.content).toEqual(upgradeSettings(DRAFT_SETTINGS_V1));

    // Version 2 is proposed from it and approved; the version 1 row stays exactly as it was.
    const proposal = await proposeSettings(t.app, office, proposalFrom(effective.stored), 'schema version 2');
    expect(proposal.content).toEqual(proposalFrom(DRAFT_SETTINGS_V1));
    await approveSettings(t.app, topExec, proposal.id);
    const after = await storedRow();
    expect(after).toEqual(before);
    expect(JSON.parse(after?.content ?? '{}')).toEqual(DRAFT_SETTINGS_V1);

    const now = await getEffectiveSettings(t.app);
    expect(now).toMatchObject({ versionId: proposal.id, version: 2, status: 'approved' });
    expect(now.stored).toEqual(now.content);
  });

  it('keeps every AI switch off after version 2 is approved with AI off', async () => {
    const switches = await getAiSwitches(t.app);
    expect(switches).toEqual({
      versionId: expect.any(String),
      aiEnabled: false,
      foreignPathEnabled: false,
      evalsLiveEnabled: false,
      machineTranslationEnabled: false,
      tasks: Object.fromEntries(AI_TASK_CODES.map((c) => [c, false])),
    });
    // The worker reads the same switches.
    expect(await getAiSwitches(t.worker)).toEqual(switches);
  });

  it('refuses to store or approve a version that switches the foreign path on', async () => {
    const foreign = structuredClone(DRAFT_SETTINGS_V2);
    foreign.ai.enabled = true;
    foreign.ai.foreignPath.enabled = true;
    await expect(proposeSettings(t.app, office, foreign, 'foreign path on')).rejects.toMatchObject({
      code: 'errors.config.foreign_path_locked',
    });
    // A row stored some other way (a script, an old release) cannot be approved either.
    const row = await t.owner
      .insertInto('tema.config_versions')
      .values({
        kind: 'settings',
        company_id: null,
        version: 3,
        content: JSON.stringify(foreign),
        note: null,
        created_by: office.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await expect(approveSettings(t.app, topExec, row.id)).rejects.toMatchObject({
      code: 'errors.config.foreign_path_locked',
    });
    expect((await getAiSwitches(t.app)).foreignPathEnabled).toBe(false);
  });

  it('refuses a company-level version that switches on a holding-only switch, before the database does', async () => {
    for (const change of [
      (d: typeof DRAFT_SETTINGS_V2) => {
        d.ai.enabled = true;
      },
      (d: typeof DRAFT_SETTINGS_V2) => {
        d.ai.evals.liveEnabled = true;
      },
      (d: typeof DRAFT_SETTINGS_V2) => {
        d.languages.machineTranslation.enabled = true;
      },
    ]) {
      const doc = structuredClone(DRAFT_SETTINGS_V2);
      change(doc);
      await expect(
        proposeSettings(t.app, office, doc, 'company switches', { companyId: companyA }),
      ).rejects.toMatchObject({ code: 'errors.config.holding_only' });
    }
    // The same document for the whole holding is accepted (and stays off until approved).
    const holdingWide = structuredClone(DRAFT_SETTINGS_V2);
    holdingWide.ai.enabled = true;
    const pending = await proposeSettings(t.app, office, holdingWide, 'AI on, holding-wide');
    expect(pending.status).toBe('pending');
    expect((await getAiSwitches(t.app)).aiEnabled).toBe(false);
  });
});
