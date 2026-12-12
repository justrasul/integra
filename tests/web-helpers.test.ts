import { describe, expect, it } from 'vitest';
import { authErrorKey } from '@/app/_lib/auth-errors';
import { createInputFromForm, revisionFromForm, updateInputFromForm } from '@/app/_lib/dictionary-form';
import { anonymiseJoinError, describeError, GENERIC_ERROR_KEY } from '@/app/_lib/errors';
import { parseJoinChoice } from '@/app/_lib/join-choice';
import { localizedName, shortHash, shortId } from '@/app/_lib/names';
import { isCurrentPath, navItems } from '@/app/_lib/nav';
import { groupKey, parseOtpAuthUri } from '@/app/_lib/otpauth';
import { isRoleCode } from '@/app/_lib/roles';
import { safeNextPath } from '@/app/_lib/safe-next';
import {
  base64UrlToBuffer,
  bufferToBase64Url,
  toCreationOptions,
  toRequestOptions,
} from '@/app/_lib/webauthn';
import type { Action } from '@/modules/access';
import { ConfigValidationError } from '@/modules/config';
import { DomainError } from '@/platform/errors';

// Pure helpers of the web application. Screens and server actions are covered end to end; these
// tests pin the small rules that decide what a person sees.

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries(entries)) data.append(name, value);
  return data;
}

describe('navItems', () => {
  it('shows only home when nothing else is allowed', () => {
    expect(navItems(() => false).map((i) => i.key)).toEqual(['home']);
  });

  it('shows every entry, in menu order, when everything is allowed', () => {
    expect(navItems(() => true).map((i) => i.key)).toEqual([
      'home',
      'dictionaries',
      'accessCodes',
      'auditLog',
      'settings',
    ]);
  });

  it('shows access codes when the person may list or issue them', () => {
    const onlyIssue = (action: Action) => action === 'access_code.issue';
    expect(navItems(onlyIssue).map((i) => i.key)).toEqual(['home', 'accessCodes']);
    const onlyAudit = (action: Action) => action === 'audit.read';
    expect(navItems(onlyAudit).map((i) => i.href)).toEqual(['/home', '/audit']);
  });

  it('marks the current entry for its page and sub-pages only', () => {
    expect(isCurrentPath('/office/dictionaries', '/office/dictionaries')).toBe(true);
    expect(isCurrentPath('/office/dictionaries/stage/abc', '/office/dictionaries')).toBe(true);
    expect(isCurrentPath('/office/dictionaries-old', '/office/dictionaries')).toBe(false);
    expect(isCurrentPath('/home', '/audit')).toBe(false);
  });
});

describe('safeNextPath', () => {
  it('keeps a local path with its query and fragment', () => {
    expect(safeNextPath('/audit?company=x&before=10#top')).toBe('/audit?company=x&before=10#top');
    expect(safeNextPath('/office/codes')).toBe('/office/codes');
  });

  it('refuses anything that could leave the site', () => {
    for (const raw of [
      'https://example.test/',
      '//example.test/',
      '/\\example.test',
      '\\\\example.test',
      'javascript:alert(1)',
      '/ /x',
      '/\t/example.test',
      'home',
      '',
      `/${'a'.repeat(600)}`,
    ]) {
      expect(safeNextPath(raw), raw).toBe('/home');
    }
    expect(safeNextPath(undefined)).toBe('/home');
    expect(safeNextPath(['/audit'])).toBe('/home');
  });

  it('never sends a person back to the sign-in or join pages', () => {
    expect(safeNextPath('/sign-in?next=/audit')).toBe('/home');
    expect(safeNextPath('/join')).toBe('/home');
    expect(safeNextPath('/sign-in', '/account/security')).toBe('/account/security');
  });
});

describe('parseOtpAuthUri', () => {
  const uri =
    'otpauth://totp/TEMA%20demo:analyst%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=TEMA%20demo&digits=6&period=30';

  it('reads the key, issuer and account', () => {
    expect(parseOtpAuthUri(uri)).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      issuer: 'TEMA demo',
      account: 'analyst@example.test',
      digits: 6,
      period: 30,
      algorithm: 'SHA1',
    });
  });

  it('takes the issuer from the label when the parameter is missing', () => {
    const parsed = parseOtpAuthUri('otpauth://totp/Issuer:someone?secret=jbswy3dpehpk3pxp');
    expect(parsed?.issuer).toBe('Issuer');
    expect(parsed?.account).toBe('someone');
    expect(parsed?.secret).toBe('JBSWY3DPEHPK3PXP');
  });

  it('rejects other schemes and keys that are not base32', () => {
    expect(parseOtpAuthUri('https://example.test/?secret=JBSWY3DP')).toBeNull();
    expect(parseOtpAuthUri('otpauth://totp/x?secret=not-base32!')).toBeNull();
    expect(parseOtpAuthUri('otpauth://totp/x')).toBeNull();
    expect(parseOtpAuthUri('not a uri')).toBeNull();
  });

  it('groups the key in fours', () => {
    expect(groupKey('JBSWY3DPEHPK3PXP')).toBe('JBSW Y3DP EHPK 3PXP');
    expect(groupKey('ABCDEF')).toBe('ABCD EF');
    expect(groupKey('')).toBe('');
  });
});

describe('authErrorKey', () => {
  it('maps the authentication error codes to messages', () => {
    expect(authErrorKey(401, 'INVALID_EMAIL_OR_PASSWORD')).toBe('errors.invalidCredentials');
    expect(authErrorKey(401, 'INVALID_CODE')).toBe('errors.invalidCode');
    expect(authErrorKey(401, 'INVALID_TWO_FACTOR_COOKIE')).toBe('errors.codeExpired');
    expect(authErrorKey(403, 'SESSION_NOT_FRESH')).toBe('errors.sessionNotFresh');
    expect(authErrorKey(503, 'AUDIT_UNAVAILABLE')).toBe('errors.signInNotRecorded');
  });

  it('treats rate limiting as too many attempts whatever the code', () => {
    expect(authErrorKey(429, 'INVALID_CODE')).toBe('errors.tooManyAttempts');
    expect(authErrorKey(429, null)).toBe('errors.tooManyAttempts');
  });

  it('falls back when the answer has no known code', () => {
    expect(authErrorKey(401, null)).toBe('errors.invalidCredentials');
    expect(authErrorKey(401, 'SOMETHING_NEW', 'errors.invalidPassword')).toBe('errors.invalidPassword');
    expect(authErrorKey(500, undefined)).toBe('errors.signInNotRecorded');
    expect(authErrorKey(400, 'SOMETHING_NEW', 'errors.passkeyFailed')).toBe('errors.passkeyFailed');
  });
});

describe('describeError', () => {
  const known = (key: string) => !key.includes('unknown') && key !== 'errors.field.out_of_range';

  it('returns null for unexpected failures, so their text is never shown', () => {
    expect(describeError(new Error('connection refused at 10.0.0.1'), known)).toBeNull();
    expect(describeError('boom', known)).toBeNull();
  });

  it('keeps the values of a known message and drops the field name', () => {
    const err = new DomainError('errors.access.password_too_short', { field: 'password', min: 12 });
    expect(describeError(err, known)).toEqual({
      key: 'errors.access.password_too_short',
      values: { min: 12 },
      fields: { password: { key: 'errors.access.password_too_short', values: { min: 12 } } },
    });
  });

  it('puts codes that belong to a field on that field', () => {
    const err = new DomainError('errors.dictionary.code_taken', { code: 'ops' });
    expect(describeError(err, known)?.fields).toEqual({
      code: { key: 'errors.dictionary.code_taken', values: { code: 'ops' } },
    });
  });

  it('turns validation issues into field messages and form-level issues into _form', () => {
    const err = new ConfigValidationError([
      { path: 'name.en', code: 'errors.field.required', values: {} },
      { path: 'name.en', code: 'errors.field.too_long', values: { max: 200 } },
      { path: 'sortOrder', code: 'errors.field.out_of_range', values: { max: 5 } },
      { path: '', code: 'errors.field.invalid_format', values: {} },
    ]);
    const described = describeError(err, known);
    expect(described?.key).toBe('errors.validation');
    expect(described?.fields).toEqual({
      'name.en': { key: 'errors.field.required', values: {} },
      sortOrder: { key: GENERIC_ERROR_KEY, values: {} },
      _form: { key: 'errors.field.invalid_format', values: {} },
    });
  });

  it('falls back to the generic message for keys the catalog does not have', () => {
    const err = new DomainError('errors.unknown_thing', { secret: 'x' });
    expect(describeError(err, known)).toEqual({ key: GENERIC_ERROR_KEY, values: {}, fields: {} });
  });
});

describe('anonymiseJoinError', () => {
  const known = () => true;
  const describe_ = (code: string, values: Record<string, string | number> = {}) => {
    const described = describeError(new DomainError(code, values), known);
    if (!described) throw new Error('expected a description');
    return described;
  };

  it('reports every code status as the same "code does not work" at the code step', () => {
    for (const code of [
      'errors.access.code_invalid',
      'errors.access.code_expired',
      'errors.access.code_revoked',
      'errors.access.code_used',
      'errors.access.code_locked',
    ]) {
      expect(anonymiseJoinError(describe_(code, { field: 'code' }), 'code')).toEqual({
        key: 'errors.access.code_invalid',
        values: {},
        fields: { code: { key: 'errors.access.code_invalid', values: {} } },
      });
    }
  });

  it('does not reveal a taken e-mail or a code problem at the account step', () => {
    const neutral = { key: 'auth.join.cannotCreate', values: {}, fields: {} };
    expect(
      anonymiseJoinError(describe_('errors.access.email_unavailable', { field: 'email' }), 'account'),
    ).toEqual(neutral);
    expect(anonymiseJoinError(describe_('errors.access.code_used'), 'account')).toEqual(neutral);
  });

  it('keeps problems the person can fix', () => {
    const tooShort = describe_('errors.access.password_too_short', { field: 'password', min: 12 });
    expect(anonymiseJoinError(tooShort, 'account')).toBe(tooShort);
  });
});

describe('dictionary form conversion', () => {
  it('builds the create input of a rejection reason', () => {
    const input = createInputFromForm(
      'rejection_reason',
      form({
        companyId: '',
        code: 'duplicate',
        'name.en': 'Duplicate',
        'name.ru': 'Дубликат',
        'name.kk': '',
        visibleToAuthor: 'on',
        sortOrder: '',
      }),
    );
    expect(input).toEqual({
      companyId: null,
      code: 'duplicate',
      name: { en: 'Duplicate', ru: 'Дубликат', kk: '' },
      visibleToAuthor: true,
    });
  });

  it('turns numbers into numbers and leaves the rest to the service schema', () => {
    const input = createInputFromForm(
      'stage',
      form({ code: 'triage', 'name.en': 'Triage', sortOrder: ' 20 ', isTerminal: '' }),
    );
    expect(input).toEqual({ code: 'triage', name: { en: 'Triage' }, sortOrder: 20, isTerminal: false });
    expect(createInputFromForm('stage', form({ sortOrder: 'twenty' })).sortOrder).toBe('twenty');
    expect(createInputFromForm('stage', form({ sortOrder: '' })).sortOrder).toBeUndefined();
  });

  it('sends null for "no escalation role" and omits fields an edit cannot change', () => {
    const input = updateInputFromForm(
      'sla',
      form({ stageId: 'x', durationValue: '3', durationUnit: 'business_days', escalateToRole: '' }),
    );
    expect(input).toEqual({ durationValue: 3, durationUnit: 'business_days', escalateToRole: null });
    expect(Object.keys(updateInputFromForm('company', form({ code: 'x', parentId: 'y' })))).toEqual(['name']);
  });

  it('reads the expected revision only when it is a whole number', () => {
    expect(revisionFromForm(form({ revision: '7' }))).toBe(7);
    expect(revisionFromForm(form({ revision: '-1' }))).toBeNull();
    expect(revisionFromForm(form({ revision: '1.5' }))).toBeNull();
    expect(revisionFromForm(form({}))).toBeNull();
  });
});

describe('names and short ids', () => {
  const name = { en: 'Holding', ru: 'Холдинг', kk: '' };

  it('uses the name in the reader’s language, then English', () => {
    expect(localizedName(name, 'ru')).toBe('Холдинг');
    expect(localizedName(name, 'kk')).toBe('Holding');
    expect(localizedName(name, 'en-XA')).toBe('Holding');
    expect(localizedName(null, 'ru')).toBe('');
  });

  it('shortens ids from the end and hashes from the start', () => {
    expect(shortId('0193b5c2-7d1e-7a00-8f00-00000000abcd')).toBe('0000abcd');
    expect(shortId(null)).toBe('');
    expect(shortHash('a'.repeat(64))).toBe('a'.repeat(12));
    expect(shortHash(undefined)).toBe('');
  });
});

describe('webauthn conversions', () => {
  it('round-trips base64url without padding', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    const encoded = bufferToBase64Url(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(new Uint8Array(base64UrlToBuffer(encoded))).toEqual(bytes);
    expect(bufferToBase64Url(base64UrlToBuffer('AQID'))).toBe('AQID');
  });

  it('decodes the binary fields of registration and sign-in options', () => {
    const creation = toCreationOptions({
      challenge: 'AQID',
      rp: { name: 'TEMA', id: 'localhost' },
      user: { id: 'BAUG', name: 'analyst', displayName: 'analyst' },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      excludeCredentials: [{ id: 'BwgJ', type: 'public-key', transports: ['internal'] }],
    });
    expect(new Uint8Array(creation.challenge as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(new Uint8Array(creation.user.id as ArrayBuffer)).toEqual(new Uint8Array([4, 5, 6]));
    expect(creation.excludeCredentials?.[0]?.transports).toEqual(['internal']);

    const request = toRequestOptions({ challenge: 'AQID', rpId: 'localhost' });
    expect(new Uint8Array(request.challenge as ArrayBuffer)).toEqual(new Uint8Array([1, 2, 3]));
    expect(request.allowCredentials).toBeUndefined();
  });
});

describe('small parsers', () => {
  it('reads the join choice cookie strictly', () => {
    expect(parseJoinChoice('ai')).toBe('ai');
    expect(parseJoinChoice('no-ai')).toBe('no-ai');
    expect(parseJoinChoice('yes')).toBeNull();
    expect(parseJoinChoice(undefined)).toBeNull();
  });

  it('knows the role codes', () => {
    expect(isRoleCode('auditor')).toBe(true);
    expect(isRoleCode('superuser')).toBe(false);
  });
});
