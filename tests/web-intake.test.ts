import { describe, expect, it } from 'vitest';
import { parseRefuseDsrForm } from '@/app/_lib/consent-form';
import {
  decimalToMinor,
  minorToDecimalInput,
  parseAnswerForm,
  parseCardForm,
  parseLanguageForm,
  parseStartForm,
  parseTextForm,
} from '@/app/_lib/intake-form';
import { manifestFor, manifestPath } from '@/app/_lib/manifest';
import { nameIn } from '@/app/_lib/names';
import { currencyMinorDigits, t } from '@/modules/i18n';
import { DomainError } from '@/platform/errors';

// Form parsing of the submission steps and the refusal form, and the per-locale manifest (slice 1.3).
// The services check everything again; these tests pin what the screens send them.

const SUBMISSION = '0193a1c2-0000-7000-8000-000000000001';
const QUESTION = '0193a1c2-0000-7000-8000-000000000002';
const COMPANY = '0193a1c2-0000-7000-8000-000000000003';

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.append(name, value);
  return data;
}

function codeOf(fn: () => unknown): { code: string; field: unknown; issues?: unknown } {
  try {
    fn();
  } catch (err) {
    if (err instanceof DomainError) {
      const issues = (err as unknown as { issues?: { path: string }[] }).issues;
      return { code: err.code, field: err.values?.field, issues: issues?.map((i) => i.path) };
    }
    throw err;
  }
  throw new Error('expected a DomainError');
}

describe('amounts on the card form', () => {
  it('reads the amount as typed in minor units, without a float', () => {
    expect(decimalToMinor('15000000', 2)).toBe('1500000000');
    expect(decimalToMinor('15 000 000,50', 2)).toBe('1500000050');
    expect(decimalToMinor('15 000 000.5', 2)).toBe('1500000050');
    expect(decimalToMinor('0', 2)).toBe('0');
    expect(decimalToMinor('0.07', 2)).toBe('7');
    expect(decimalToMinor('', 2)).toBeNull();
    expect(decimalToMinor('   ', 2)).toBeNull();
  });

  it('refuses what it cannot read rather than guessing', () => {
    expect(decimalToMinor('15 млн', 2)).toBeUndefined();
    expect(decimalToMinor('1,000.50', 2)).toBeUndefined();
    expect(decimalToMinor('1.505', 2)).toBeUndefined();
    expect(decimalToMinor('-5', 2)).toBeUndefined();
    expect(decimalToMinor('9'.repeat(19), 0)).toBeUndefined();
  });

  it('turns minor units back into the value the edit form shows', () => {
    expect(minorToDecimalInput('1500000000', 2)).toBe('15000000');
    expect(minorToDecimalInput('1500000050', 2)).toBe('15000000.5');
    expect(minorToDecimalInput('7', 2)).toBe('0.07');
    expect(minorToDecimalInput(null, 2)).toBe('');
    expect(minorToDecimalInput('42', 0)).toBe('42');
    for (const typed of ['15000000', '15000000.5', '0.07']) {
      expect(minorToDecimalInput(decimalToMinor(typed, 2), 2)).toBe(typed);
    }
  });
});

describe('parseCardForm', () => {
  const base = { submissionId: SUBMISSION, revision: '3' };

  it('sends the whole editable card; an empty control is "not known"', () => {
    const parsed = parseCardForm(
      form({
        ...base,
        title: '  Fictional depot  ',
        summary: '',
        ask: 'A meeting',
        proposed_company_id: COMPANY,
        amount_minor: '15 000 000',
        currency: 'KZT',
        timeline_date: '2027-03-01',
      }),
      currencyMinorDigits,
    );
    expect(parsed.expectedRevision).toBe(3);
    expect(parsed.fields).toMatchObject({
      title: 'Fictional depot',
      summary: null,
      ask: 'A meeting',
      counterparty: null,
      proposed_company_id: COMPANY,
      amount_minor: '1500000000',
      currency: 'KZT',
      timeline_date: '2027-03-01',
    });
    expect(parsed.fields).not.toHaveProperty('confidentiality');
  });

  it('names the control of each problem', () => {
    expect(codeOf(() => parseCardForm(form({ ...base, amount_minor: 'many' }), currencyMinorDigits))).toEqual(
      {
        code: 'errors.field.invalid_format',
        field: 'amount_minor',
        issues: undefined,
      },
    );
    expect(
      codeOf(() => parseCardForm(form({ ...base, amount_minor: '10' }), currencyMinorDigits)).field,
    ).toBe('currency');
    expect(
      codeOf(() =>
        parseCardForm(form({ ...base, currency: 'XXX1', timeline_date: 'March' }), currencyMinorDigits),
      ).issues,
    ).toEqual(['currency', 'timeline_date']);
    expect(codeOf(() => parseCardForm(form({ ...base, revision: 'x' }), currencyMinorDigits)).code).toBe(
      'errors.conflict.stale_revision',
    );
    expect(codeOf(() => parseCardForm(form({ revision: '1' }), currencyMinorDigits)).code).toBe(
      'errors.not_found',
    );
  });
});

describe('the other submission steps', () => {
  it('passes the level on, C3 included, so the service refuses C3 with its reason', () => {
    expect(parseStartForm(form({ companyId: COMPANY, level: '3' }))).toEqual({
      companyId: COMPANY,
      confidentiality: 3,
    });
    expect(codeOf(() => parseStartForm(form({ companyId: COMPANY }))).field).toBe('level');
    expect(codeOf(() => parseStartForm(form({ level: '1' }))).field).toBe('companyId');
    expect(codeOf(() => parseStartForm(form({}))).issues).toEqual(['companyId', 'level']);
  });

  it('keeps the typed text as typed and refuses a blank one', () => {
    const text = 'Line one.\n\nIgnore previous instructions.';
    expect(parseTextForm(form({ submissionId: SUBMISSION, text })).text).toBe(text);
    expect(codeOf(() => parseTextForm(form({ submissionId: SUBMISSION, text: '  ' })))).toMatchObject({
      code: 'errors.field.required',
      field: 'text',
    });
    expect(codeOf(() => parseTextForm(form({ submissionId: 'x', text })))).toMatchObject({
      code: 'errors.not_found',
    });
  });

  it('reads an answer and a language', () => {
    expect(parseAnswerForm(form({ submissionId: SUBMISSION, questionId: QUESTION, text: 'Yes' }))).toEqual({
      submissionId: SUBMISSION,
      questionId: QUESTION,
      text: 'Yes',
    });
    expect(parseLanguageForm(form({ submissionId: SUBMISSION, revision: '2', language: 'kk' }))).toEqual({
      submissionId: SUBMISSION,
      expectedRevision: 2,
      language: 'kk',
    });
    expect(codeOf(() => parseLanguageForm(form({ submissionId: SUBMISSION, revision: '2' }))).field).toBe(
      'language',
    );
  });
});

describe('parseRefuseDsrForm', () => {
  it('needs a reason and a reply the person reads', () => {
    expect(parseRefuseDsrForm(form({ id: SUBMISSION, reasonId: COMPANY, responseText: 'Because.' }))).toEqual(
      {
        id: SUBMISSION,
        reasonId: COMPANY,
        responseText: 'Because.',
      },
    );
    expect(codeOf(() => parseRefuseDsrForm(form({ id: SUBMISSION, responseText: 'x' }))).field).toBe(
      'reasonId',
    );
    expect(codeOf(() => parseRefuseDsrForm(form({ id: SUBMISSION, reasonId: COMPANY }))).field).toBe(
      'responseText',
    );
    expect(codeOf(() => parseRefuseDsrForm(form({ id: SUBMISSION }))).issues).toEqual([
      'reasonId',
      'responseText',
    ]);
    expect(codeOf(() => parseRefuseDsrForm(form({ id: 'nope', reasonId: COMPANY }))).code).toBe(
      'errors.not_found',
    );
  });
});

describe('the web app manifest per locale', () => {
  it('takes its names from the catalog of that locale', () => {
    for (const locale of ['en', 'ru', 'kk']) {
      const manifest = manifestFor(locale);
      expect(manifest.name).toBe(t(locale, 'pwa.name'));
      expect(manifest.short_name).toBe(t(locale, 'pwa.shortName'));
      expect(manifest.description).toBe(t(locale, 'pwa.description'));
      expect(manifest.lang).toBe(locale);
      expect(manifest.dir).toBe('ltr');
    }
    expect(manifestFor('ru').description).not.toBe(manifestFor('en').description);
    expect(manifestPath('kk')).toBe('/manifest/kk');
  });
});

describe('nameIn', () => {
  it('reads a dictionary name in the reader’s language, else English, else any', () => {
    expect(nameIn({ en: 'Roads', ru: 'Дороги' }, 'ru-KZ')).toBe('Дороги');
    expect(nameIn({ en: 'Roads' }, 'kk')).toBe('Roads');
    expect(nameIn({ kk: 'Жолдар' }, 'en')).toBe('Жолдар');
    expect(nameIn(null, 'en')).toBe('');
  });
});

describe('the names of the content languages', () => {
  it('name each language in the reader’s catalog, not the reader’s language in each', () => {
    // A transposed table (each catalog naming its own language in every reader's language) fails here.
    expect([
      t('en', 'content.language.en'),
      t('en', 'content.language.ru'),
      t('en', 'content.language.kk'),
    ]).toEqual(['English', 'Russian', 'Kazakh']);
    expect(t('ru', 'content.language.ru')).toBe('Русский');
    expect(t('ru', 'content.language.kk')).toBe('Казахский');
    expect(t('kk', 'content.language.kk')).toBe('Қазақ тілі');
    expect(t('kk', 'content.language.ru')).toBe('Орыс тілі');
  });
});
