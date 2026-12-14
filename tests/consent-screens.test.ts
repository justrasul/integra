import { describe, expect, it } from 'vitest';
import {
  FormValidationError,
  parseCloseDsrForm,
  parseDsrForm,
  parseGrantForm,
  parseReacceptForm,
  parseWithdrawForm,
} from '@/app/_lib/consent-form';
import {
  AFTER_REACCEPT,
  aiReviewValue,
  crossBorderTickVisible,
  dsrDue,
  dsrResponsePeriodSet,
  reacceptPath,
  reacceptReason,
} from '@/app/_lib/consent-view';
import { describeError } from '@/app/_lib/errors';
import { AI_REVIEW_FIELD, CROSS_BORDER_FIELD, PERSONAL_DATA_FIELD } from '@/app/_lib/join-form';
import { safeNextPath } from '@/app/_lib/safe-next';
import { isDomainError } from '@/platform/errors';

// The rules behind the consent, privacy, submission and request screens of slice 1.2 (pure parts).
// The screens themselves are covered end to end in e2e/consent-v3.spec.ts.

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.append(name, value);
  return data;
}

function codeOf(fn: () => unknown): { code: string; field?: unknown } {
  try {
    fn();
  } catch (err) {
    if (isDomainError(err)) return { code: err.code, field: err.values?.field };
    throw err;
  }
  throw new Error('expected a DomainError');
}

describe('crossBorderTickVisible', () => {
  it('shows the tick only while the foreign path is on; otherwise "Nothing is sent abroad"', () => {
    expect(crossBorderTickVisible({ foreignPathEnabled: false })).toBe(false);
    expect(crossBorderTickVisible({ foreignPathEnabled: true })).toBe(true);
  });
});

describe('aiReviewValue', () => {
  it('reads AI as on only while an AI consent is granted at the current wording', () => {
    expect(aiReviewValue({ aiProcessing: 'granted' })).toBe('on');
    expect(aiReviewValue({ aiProcessing: 'refused' })).toBe('off');
    expect(aiReviewValue({ aiProcessing: 'withdrawn' })).toBe('off');
    expect(aiReviewValue({ aiProcessing: 'none' })).toBe('not_chosen');
  });
});

describe('reacceptReason', () => {
  const current = 'draft-2026-12-14.4';
  it('names an older wording, a withdrawal, no consent, or a missing AI choice', () => {
    expect(
      reacceptReason({ personalData: false, acceptedVersion: 'draft-2026-12-12.2', textVersion: current }),
    ).toBe('changed');
    expect(reacceptReason({ personalData: false, acceptedVersion: current, textVersion: current })).toBe(
      'withdrawn',
    );
    expect(reacceptReason({ personalData: false, acceptedVersion: null, textVersion: current })).toBe('none');
    expect(reacceptReason({ personalData: true, acceptedVersion: current, textVersion: current })).toBe(
      'ai_choice',
    );
  });

  it('returns to the submission page by default, through a same-site path only', () => {
    expect(AFTER_REACCEPT).toBe('/submit');
    expect(reacceptPath('/submit')).toBe('/consent?next=%2Fsubmit');
    expect(safeNextPath('https://elsewhere.example/', AFTER_REACCEPT)).toBe('/submit');
  });
});

describe('dsrDue', () => {
  const base = { status: 'open' as const, answeredAt: null };
  it('says "not set" while the response period waits for the lawyers, never an invented date', () => {
    expect(dsrDue({ ...base, kind: 'access', dueAt: null })).toEqual({ kind: 'not_set' });
    const at = new Date('2027-01-15T00:00:00Z');
    expect(dsrDue({ ...base, kind: 'objection', dueAt: at })).toEqual({ kind: 'date', at });
  });

  it('marks a withdrawal as answered automatically and a closed request by its closing date', () => {
    const answeredAt = new Date('2026-12-14T10:00:00Z');
    expect(dsrDue({ kind: 'withdrawal', status: 'answered', dueAt: null, answeredAt })).toEqual({
      kind: 'automatic',
    });
    expect(dsrDue({ kind: 'access', status: 'refused', dueAt: null, answeredAt })).toEqual({
      kind: 'closed',
      at: answeredAt,
    });
  });
});

describe('dsrResponsePeriodSet', () => {
  const settings = (status: 'approved' | 'draft', responseDays: number | null) => ({
    status,
    content: { dataSubjectRequests: { responseDays } },
  });
  it('is set only by an approved settings version (test values, not proposals)', () => {
    expect(dsrResponsePeriodSet(settings('approved', 10))).toBe(true);
    // The draft shipped with the release is "to be approved": its value sets nothing (review of slice 1.2).
    expect(dsrResponsePeriodSet(settings('draft', 10))).toBe(false);
    expect(dsrResponsePeriodSet(settings('approved', null))).toBe(false);
    expect(dsrResponsePeriodSet(settings('draft', null))).toBe(false);
  });
});

describe('parseReacceptForm', () => {
  it('takes the personal-data tick and an explicit AI choice', () => {
    expect(parseReacceptForm(form({ [PERSONAL_DATA_FIELD]: 'on', [AI_REVIEW_FIELD]: 'ai' }))).toEqual({
      personalData: true,
      aiProcessing: true,
      crossBorderTransfer: false,
    });
    expect(
      parseReacceptForm(
        form({ [PERSONAL_DATA_FIELD]: 'on', [AI_REVIEW_FIELD]: 'no-ai', [CROSS_BORDER_FIELD]: 'on' }),
      ),
    ).toEqual({ personalData: true, aiProcessing: false, crossBorderTransfer: true });
  });

  it('refuses a missing personal-data tick on its control', () => {
    expect(codeOf(() => parseReacceptForm(form({ [AI_REVIEW_FIELD]: 'ai' })))).toEqual({
      code: 'errors.access.consent_required',
      field: 'consents',
    });
  });

  it('refuses a missing AI choice: neither option is preselected and nothing is assumed', () => {
    expect(codeOf(() => parseReacceptForm(form({ [PERSONAL_DATA_FIELD]: 'on' })))).toEqual({
      code: 'errors.access.ai_choice_required',
      field: 'aiProcessing',
    });
    expect(
      codeOf(() => parseReacceptForm(form({ [PERSONAL_DATA_FIELD]: 'on', [AI_REVIEW_FIELD]: 'maybe' }))).code,
    ).toBe('errors.access.ai_choice_required');
  });

  it('reports both missing controls at once, each on its own field', () => {
    let caught: unknown;
    try {
      parseReacceptForm(form({}));
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(FormValidationError);
    const described = describeError(caught, () => true);
    expect(described?.fields.consents?.key).toBe('errors.access.consent_required');
    expect(described?.fields.aiProcessing?.key).toBe('errors.access.ai_choice_required');
  });
});

describe('Privacy and request forms', () => {
  it('accepts only the known purposes', () => {
    expect(parseWithdrawForm(form({ purpose: 'personal_data' }))).toEqual({ purpose: 'personal_data' });
    expect(parseGrantForm(form({ purpose: 'ai_processing' }))).toEqual({ purpose: 'ai_processing' });
    // Personal data is given on the re-acceptance screen, with the AI choice, not by a lone button.
    expect(codeOf(() => parseGrantForm(form({ purpose: 'personal_data' }))).code).toBe(
      'errors.field.invalid_format',
    );
    expect(codeOf(() => parseWithdrawForm(form({ purpose: 'everything' }))).field).toBe('purpose');
  });

  it('files access, objection and explanation requests; a withdrawal comes only with a withdrawal', () => {
    expect(parseDsrForm(form({ kind: 'access' }))).toEqual({ kind: 'access' });
    expect(codeOf(() => parseDsrForm(form({})))).toEqual({ code: 'errors.field.required', field: 'kind' });
    expect(codeOf(() => parseDsrForm(form({ kind: 'withdrawal' })))).toEqual({
      code: 'errors.field.invalid_format',
      field: 'kind',
    });
  });

  it('closes a request by id and outcome; a malformed id reads as not found', () => {
    const id = '0193b8a2-1c4d-7e5f-8a9b-0c1d2e3f4a5b';
    expect(parseCloseDsrForm(form({ id, outcome: 'refused' }))).toEqual({ id, outcome: 'refused' });
    expect(codeOf(() => parseCloseDsrForm(form({ id: 'x', outcome: 'answered' }))).code).toBe(
      'errors.not_found',
    );
    expect(codeOf(() => parseCloseDsrForm(form({ id, outcome: 'ignored' }))).field).toBe('outcome');
  });
});
