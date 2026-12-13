import { describe, expect, it } from 'vitest';
import { KINDS } from '../src/modules/config/dictionary-kinds';
import { NAME_MAX_LENGTH } from '../src/modules/config/fields';
import {
  DRAFT_SETTINGS_V1,
  DRAFT_SETTINGS_V2,
  settingsSchema,
  settingsV2Schema,
} from '../src/modules/config/settings-schema';
import { ConfigValidationError, type FieldIssue, parseInput } from '../src/modules/config/validation';

// Input validation without a database: every invalid field becomes a message key in the `errors`
// namespace with its path, so a form can show it next to the field in the reader's language.

const COMPANY_ID = '01890a5d-ac96-774b-bcce-b302099a8057';

function issuesOf(run: () => unknown): FieldIssue[] {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigValidationError);
    expect((error as ConfigValidationError).code).toBe('errors.validation');
    return (error as ConfigValidationError).issues;
  }
  throw new Error('expected a validation error');
}

describe('dictionary input', () => {
  const department = KINDS.department.create;

  it('trims names, folds codes and ids to lower case, and drops blank translations', () => {
    expect(
      parseInput(department, {
        companyId: COMPANY_ID.toUpperCase(),
        code: ' Legal ',
        name: { en: ' Legal ', ru: '  ', kk: '' },
      }),
    ).toEqual({ companyId: COMPANY_ID, code: 'legal', name: { en: 'Legal' }, headUserId: null });
  });

  it('names every invalid field with a message key', () => {
    const issues = issuesOf(() =>
      parseInput(department, {
        code: 'L',
        name: { en: 'x'.repeat(NAME_MAX_LENGTH + 1), fr: 'Juridique' },
        headUserId: 'someone',
        colour: 'blue',
      }),
    );
    expect(issues).toEqual(
      expect.arrayContaining([
        { path: 'companyId', code: 'errors.field.required', values: {} },
        { path: 'code', code: 'errors.field.invalid_format', values: {} },
        { path: 'name.en', code: 'errors.field.too_long', values: { max: NAME_MAX_LENGTH } },
        { path: 'name.fr', code: 'errors.field.invalid_format', values: {} },
        { path: 'headUserId', code: 'errors.field.invalid_format', values: {} },
        { path: 'colour', code: 'errors.field.invalid_format', values: {} },
      ]),
    );
    expect(
      issuesOf(() => parseInput(department, { companyId: COMPANY_ID, code: 'legal', name: { en: ' ' } })),
    ).toEqual([{ path: 'name.en', code: 'errors.field.required', values: {} }]);
  });

  it('keeps numbers within their column types and units within the list', () => {
    const issues = issuesOf(() =>
      parseInput(KINDS.sla.create, { stageId: COMPANY_ID, durationValue: 0, durationUnit: 'weeks' }),
    );
    expect(issues).toEqual([
      { path: 'durationValue', code: 'errors.field.out_of_range', values: {} },
      { path: 'durationUnit', code: 'errors.field.invalid_format', values: {} },
    ]);
    expect(
      issuesOf(() =>
        parseInput(KINDS.stage.create, { code: 'new', name: { en: 'New' }, sortOrder: 2 ** 31 }),
      ),
    ).toEqual([{ path: 'sortOrder', code: 'errors.field.out_of_range', values: {} }]);
  });

  it('does not accept permanent fields in an update', () => {
    expect(
      issuesOf(() => parseInput(KINDS.department.update, { code: 'law', companyId: COMPANY_ID })),
    ).toEqual([
      { path: 'code', code: 'errors.field.invalid_format', values: {} },
      { path: 'companyId', code: 'errors.field.invalid_format', values: {} },
    ]);
    expect(parseInput(KINDS.department.update, {})).toEqual({});
  });
});

describe('settings document', () => {
  it('accepts the shipped drafts of both shapes', () => {
    expect(parseInput(settingsSchema, DRAFT_SETTINGS_V1)).toEqual(DRAFT_SETTINGS_V1);
    expect(parseInput(settingsSchema, DRAFT_SETTINGS_V2)).toEqual(DRAFT_SETTINGS_V2);
    expect(parseInput(settingsV2Schema, DRAFT_SETTINGS_V2)).toEqual(DRAFT_SETTINGS_V2);
  });

  it('rejects nonsense values with the path of each field', () => {
    const bad = structuredClone(DRAFT_SETTINGS_V1) as unknown as Record<string, Record<string, unknown>>;
    bad.timeZone = 'Mars/Olympus' as never;
    (bad.quietHours as Record<string, unknown>).from = '25:00';
    (bad.temaMeter as Record<string, unknown>).lowConfidenceThreshold = 0;
    (bad.twoKeyRule as Record<string, unknown>).thresholdMinor = 1_000_000;
    const issues = issuesOf(() => parseInput(settingsSchema, bad));
    expect(issues).toEqual(
      expect.arrayContaining([
        { path: 'timeZone', code: 'errors.field.invalid_format', values: {} },
        { path: 'quietHours.from', code: 'errors.field.invalid_format', values: {} },
        { path: 'temaMeter.lowConfidenceThreshold', code: 'errors.field.out_of_range', values: {} },
        { path: 'twoKeyRule.thresholdMinor', code: 'errors.field.invalid_format', values: {} },
      ]),
    );
    expect(issues).toHaveLength(4);
  });

  it('offers as default language only a locale people can be given', () => {
    for (const [tag, ok] of [
      ['kk', true],
      ['ru', true],
      ['fr', false],
      ['en-XA', false],
      ['ar-XB', false],
    ] as const) {
      const doc = { ...structuredClone(DRAFT_SETTINGS_V1), defaultLocale: tag };
      if (ok) expect(parseInput(settingsSchema, doc).defaultLocale).toBe(tag);
      else
        expect(issuesOf(() => parseInput(settingsSchema, doc))).toEqual([
          { path: 'defaultLocale', code: 'errors.field.invalid_format', values: {} },
        ]);
    }
  });

  it('requires a known document shape and at least one Tema-meter weight', () => {
    const next = { ...structuredClone(DRAFT_SETTINGS_V1), schemaVersion: 3 };
    expect(issuesOf(() => parseInput(settingsSchema, next))).toEqual([
      { path: 'schemaVersion', code: 'errors.field.invalid_format', values: {} },
    ]);
    // A version 1 document that claims version 2 lacks every new key, and each is named.
    const relabelled = { ...structuredClone(DRAFT_SETTINGS_V1), schemaVersion: 2 };
    expect(issuesOf(() => parseInput(settingsSchema, relabelled))).toEqual(
      expect.arrayContaining([
        { path: 'ai', code: 'errors.field.required', values: {} },
        { path: 'temaMeter.runs', code: 'errors.field.required', values: {} },
        { path: 'retention.transcriptDays', code: 'errors.field.required', values: {} },
      ]),
    );
    const noWeights = structuredClone(DRAFT_SETTINGS_V1);
    noWeights.temaMeter.weights = {};
    expect(issuesOf(() => parseInput(settingsSchema, noWeights))).toEqual([
      { path: 'temaMeter.weights', code: 'errors.field.invalid_format', values: {} },
    ]);
  });
});

describe('settings document, version 2', () => {
  const v2 = () => structuredClone(DRAFT_SETTINGS_V2);

  it('needs at least one valid run and no more valid runs than runs', () => {
    const tooMany = v2();
    tooMany.temaMeter.minValidRuns = tooMany.temaMeter.runs + 1;
    expect(issuesOf(() => parseInput(settingsSchema, tooMany))).toEqual([
      { path: 'temaMeter.minValidRuns', code: 'errors.field.out_of_range', values: {} },
    ]);
    const none = v2();
    none.temaMeter.minValidRuns = 0;
    expect(issuesOf(() => parseInput(settingsSchema, none))).toEqual([
      { path: 'temaMeter.minValidRuns', code: 'errors.field.out_of_range', values: {} },
    ]);
    const one = v2();
    one.temaMeter.minValidRuns = 1;
    expect(parseInput(settingsV2Schema, one).temaMeter).toMatchObject({ runs: 3, minValidRuns: 1 });
  });

  it('takes content languages only from the locales people can be given, each once', () => {
    for (const [tags, ok] of [
      [['kk', 'ru', 'en'], true],
      [['ru'], true],
      [[], false],
      [['kk', 'kk'], false],
      [['en', 'en-XA'], false],
      [['fr'], false],
    ] as const) {
      const doc = v2();
      doc.languages.contentLocales = [...tags];
      if (ok) expect(parseInput(settingsV2Schema, doc).languages.contentLocales).toEqual(tags);
      else expect(() => parseInput(settingsSchema, doc)).toThrow(ConfigValidationError);
    }
  });

  it('keeps periods positive or not set, limits whole and not negative', () => {
    const doc = v2();
    doc.retention.transcriptDays = 0;
    doc.dataSubjectRequests.responseDays = 30.5;
    doc.intake.maxAudioSeconds = -1;
    doc.documents.ocrMinCharsPerPage = 0;
    expect(issuesOf(() => parseInput(settingsSchema, doc))).toEqual(
      expect.arrayContaining([
        { path: 'retention.transcriptDays', code: 'errors.field.out_of_range', values: {} },
        { path: 'dataSubjectRequests.responseDays', code: 'errors.field.invalid_format', values: {} },
        { path: 'intake.maxAudioSeconds', code: 'errors.field.out_of_range', values: {} },
        { path: 'documents.ocrMinCharsPerPage', code: 'errors.field.out_of_range', values: {} },
      ]),
    );
    const zero = v2();
    zero.intake.maxAudioSeconds = 0;
    expect(parseInput(settingsV2Schema, zero).intake.maxAudioSeconds).toBe(0);
  });

  it('refuses a key that a later slice sets, until that slice adds it with its checks', () => {
    for (const [group, key] of [
      ['intake', 'maxFileBytes'],
      ['intake', 'uploadTokenMinutes'],
      ['temaMeter', 'confidence'],
    ] as const) {
      const doc = v2() as unknown as Record<string, Record<string, unknown>>;
      (doc[group] as Record<string, unknown>)[key] = 1;
      expect(issuesOf(() => parseInput(settingsSchema, doc))).toEqual([
        { path: `${group}.${key}`, code: 'errors.field.invalid_format', values: {} },
      ]);
    }
    for (const group of ['limits', 'duplicates']) {
      const doc = { ...v2(), [group]: {} };
      expect(issuesOf(() => parseInput(settingsSchema, doc))).toEqual([
        { path: group, code: 'errors.field.invalid_format', values: {} },
      ]);
    }
  });

  it('names every AI task switch and nothing else', () => {
    const doc = v2() as unknown as { ai: { tasks: Record<string, unknown> } };
    doc.ai.tasks.faceRecognition = { enabled: false };
    expect(issuesOf(() => parseInput(settingsSchema, doc))).toEqual([
      { path: 'ai.tasks.faceRecognition', code: 'errors.field.invalid_format', values: {} },
    ]);
  });
});
