import { describe, expect, it } from 'vitest';
import type { AppendAuditInput } from './append';
import { buildEntryBody } from './append';
import { AuditInputError, assertNoPersonalData } from './guard';

const company = '01937c00-0000-7000-8000-000000000001';
const user = '01937c00-0000-7000-8000-0000000000aa';

function input(over: Partial<AppendAuditInput> = {}): AppendAuditInput {
  return {
    companyId: company,
    action: 'dictionary.updated',
    actor: { id: user, role: 'protocol_office' },
    subject: { type: 'department', id: '01937c00-0000-7000-8000-0000000000d1' },
    before: { revision: 1, active: true },
    after: { revision: 2, active: false },
    requestId: 'req-1',
    ...over,
  };
}

describe('personal-data guard', () => {
  it.each([
    ['email', { email: 'x' }],
    ['display_name', { display_name: 'x' }],
    ['displayName', { displayName: 'x' }],
    ['name_i18n', { name_i18n: { en: 'Legal' } }],
    ['phone_number nested', { user: { phone_number: '1' } }],
    ['access_token in an array', { items: [{ access_token: 't' }] }],
    ['code', { code: 'ABCD' }],
    ['password', { password: 'p' }],
    ['secret', { client_secret: 's' }],
    ['IIN', { IIN: '1' }],
    ['an e-mail address as a value', { note: 'someone@example.test' }],
  ])('rejects %s', (_label, value) => {
    expect(() => assertNoPersonalData(value, 'after')).toThrow(AuditInputError);
  });

  it('accepts IDs, revisions, flags and amounts as strings', () => {
    expect(() =>
      assertNoPersonalData(
        {
          user_id: user,
          revision: 3,
          active: true,
          amount_minor: '1500000',
          currency: 'KZT',
          ids: [user],
          role: 'curator',
          nested: { company_id: company, valid_to: null },
        },
        'after',
      ),
    ).not.toThrow();
  });

  it('names the offending key, never the value', () => {
    expect(() => assertNoPersonalData({ contact: { email: 'secret-value' } }, 'after')).toThrow(
      /after\.contact\.email/,
    );
    try {
      assertNoPersonalData({ contact: { email: 'secret-value' } }, 'after');
    } catch (e) {
      expect((e as Error).message).not.toContain('secret-value');
    }
  });
});

describe('entry body', () => {
  it('is canonical JSON with all ten keys', () => {
    const body = buildEntryBody(input());
    expect(Object.keys(JSON.parse(body))).toEqual([
      'action',
      'actor_id',
      'actor_role',
      'after',
      'before',
      'company_id',
      'request_id',
      'subject_id',
      'subject_type',
      'v',
    ]);
    expect(body.startsWith('{"action":"dictionary.updated","actor_id":')).toBe(true);
    expect(JSON.parse(buildEntryBody(input({ before: undefined, requestId: undefined }))).before).toBeNull();
  });

  it.each([
    ['a reads-lane action', input({ action: 'audit.log_viewed' })],
    ['an unregistered action', input({ action: 'topic.vanished' as AppendAuditInput['action'] })],
    ['a company that is not a UUID', input({ companyId: 'holding' })],
    ['an upper-case UUID', input({ companyId: company.toUpperCase() })],
    ['an actor id that is not a UUID', input({ actor: { id: 'me', role: 'curator' } })],
    ['a subject type that is not a code', input({ subject: { type: 'Topic Card', id: null } })],
    ['a subject id with spaces', input({ subject: { type: 'topic', id: 'T 1' } })],
    ['a request id with a slash', input({ requestId: 'a/b' })],
    ['personal data in after', input({ after: { email: 'a@b.c' } })],
    ['a NaN amount', input({ after: { ratio: Number.NaN } })],
  ])('rejects %s', (_label, bad) => {
    expect(() => buildEntryBody(bad)).toThrow();
  });
});
