import { redirect } from 'next/navigation';
import { describe, expect, it } from 'vitest';
import { AUDIT_SUBJECT_TYPES, cellText, subjectTypeLabel } from '@/app/_lib/audit-labels';
import { authErrorKey } from '@/app/_lib/auth-errors';
import {
  CREATE_FIELDS,
  createDefaults,
  createInputFromForm,
  revisionFromForm,
  updateInputFromForm,
} from '@/app/_lib/dictionary-form';
import {
  anonymiseJoinError,
  describeError,
  type ErrorDescription,
  GENERIC_ERROR_KEY,
} from '@/app/_lib/errors';
import { AI_REVIEW_FIELD, consentsFromJoinForm } from '@/app/_lib/join-form';
import { localizedName, shortHash, shortId } from '@/app/_lib/names';
import { currentHref, hasAuthorRole, isCurrentPath, navItems, navPerson } from '@/app/_lib/nav';
import { groupKey, parseOtpAuthUri } from '@/app/_lib/otpauth';
import { showsForbidden } from '@/app/_lib/page-title';
import { isRoleCode } from '@/app/_lib/roles';
import { safeNextPath } from '@/app/_lib/safe-next';
import {
  base64UrlToBuffer,
  bufferToBase64Url,
  toCreationOptions,
  toRequestOptions,
} from '@/app/_lib/webauthn';
import { entryRow, type RowText } from '@/app/(app)/office/dictionaries/display';
import type { Lookups } from '@/app/(app)/office/dictionaries/options';
import { guardAction, unansweredState } from '@/components/action-guard';
import { type Actor, canInAnyCompany, JoinValidationError, type RoleAction } from '@/modules/access';
import { ConfigValidationError, DICTIONARY_KINDS, type DictionaryEntry } from '@/modules/config';
import { KINDS } from '@/modules/config/dictionary-kinds';
import { loadMessages } from '@/modules/i18n';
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
      'decisions',
      'dictionaries',
      'accessCodes',
      'requests',
      'auditLog',
      'settings',
    ]);
  });

  it('adds the author’s own entries (submit a topic, their topics, privacy) for the author role only', () => {
    expect(navItems(() => false, { author: true }).map((i) => i.href)).toEqual([
      '/home',
      '/submit',
      '/cabinet',
      '/cabinet/privacy',
    ]);
    expect(navItems(() => false, { author: false }).map((i) => i.key)).toEqual(['home']);
    expect(hasAuthorRole({ roles: [{ role: 'author' }] })).toBe(true);
    expect(hasAuthorRole({ roles: [{ role: 'curator' }] })).toBe(false);
  });

  it('shows the routing queue to the protocol office only, not to an author who may read topics', () => {
    const onlyTopics = (action: RoleAction) => action === 'topic.read';
    expect(navItems(onlyTopics, { author: true }).map((i) => i.key)).toEqual([
      'home',
      'submit',
      'cabinet',
      'privacy',
    ]);
    expect(navItems(onlyTopics, { protocolOffice: true }).map((i) => i.href)).toEqual([
      '/home',
      '/office/routing',
    ]);
    expect(navItems(() => false, { protocolOffice: true }).map((i) => i.key)).toEqual(['home']);
    expect(navPerson({ roles: [{ role: 'protocol_office' }] })).toEqual({
      author: false,
      protocolOffice: true,
    });
  });

  it('shows the request register to whoever may read it (protocol office, auditor)', () => {
    const onlyDsr = (action: RoleAction) => action === 'dsr.read';
    expect(navItems(onlyDsr).map((i) => i.href)).toEqual(['/home', '/office/requests']);
  });

  it('shows access codes when the person may list or issue them', () => {
    const onlyIssue = (action: RoleAction) => action === 'access_code.issue';
    expect(navItems(onlyIssue).map((i) => i.key)).toEqual(['home', 'accessCodes']);
    const onlyAudit = (action: RoleAction) => action === 'audit.read';
    expect(navItems(onlyAudit).map((i) => i.href)).toEqual(['/home', '/audit']);
  });

  it('marks the current entry for its page and sub-pages only', () => {
    expect(isCurrentPath('/office/dictionaries', '/office/dictionaries')).toBe(true);
    expect(isCurrentPath('/office/dictionaries/stage/abc', '/office/dictionaries')).toBe(true);
    expect(isCurrentPath('/office/dictionaries-old', '/office/dictionaries')).toBe(false);
    expect(isCurrentPath('/home', '/audit')).toBe(false);
  });

  it('marks the most specific entry: Privacy, not My topics, on the privacy page', () => {
    const hrefs = ['/home', '/submit', '/cabinet', '/cabinet/privacy'];
    expect(currentHref('/cabinet/privacy', hrefs)).toBe('/cabinet/privacy');
    expect(currentHref('/cabinet/T-2026-000001', hrefs)).toBe('/cabinet');
    expect(currentHref('/submit/0193a1c2-0000-7000-8000-000000000001', hrefs)).toBe('/submit');
    expect(currentHref('/audit', hrefs)).toBeNull();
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

  it('refuses paths that become protocol-relative once dot segments are resolved', () => {
    for (const raw of [
      '/.//evil.example',
      '/.//evil.example/phish',
      '/a/..//evil.example',
      '/start/..//evil.example/x',
      '/%2e//evil.example',
      '/%2e%2e//evil.example',
      '/%2E%2E//evil.example',
      '/a/b/../..//evil.example',
    ]) {
      expect(safeNextPath(raw), raw).toBe('/home');
    }
    expect(safeNextPath('/a/../audit')).toBe('/audit');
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

describe('join form consents', () => {
  const form = (entries: Record<string, string>) => {
    const data = new FormData();
    for (const [k, v] of Object.entries(entries)) data.set(k, v);
    return data;
  };

  it('records no AI choice when the person picked neither option', () => {
    // Before the fix an untouched form meant "AI consent given" (the opt-out box was unticked).
    expect(consentsFromJoinForm(form({ consentPersonalData: 'on' }))).toEqual({
      personalData: true,
      aiProcessing: null,
    });
  });

  it('reads an explicit choice either way, and nothing else', () => {
    expect(consentsFromJoinForm(form({ [AI_REVIEW_FIELD]: 'ai' })).aiProcessing).toBe(true);
    expect(consentsFromJoinForm(form({ [AI_REVIEW_FIELD]: 'no-ai' })).aiProcessing).toBe(false);
    expect(consentsFromJoinForm(form({ [AI_REVIEW_FIELD]: 'yes' })).aiProcessing).toBeNull();
    expect(consentsFromJoinForm(form({ [AI_REVIEW_FIELD]: 'ai' })).personalData).toBe(false);
  });
});

describe('join form errors', () => {
  it('puts every problem of the account step on its own field at once', () => {
    const err = new JoinValidationError([
      { path: 'email', code: 'errors.field.invalid_email', values: {} },
      { path: 'password', code: 'errors.access.password_too_short', values: { min: 12 } },
      { path: 'aiProcessing', code: 'errors.access.ai_choice_required', values: {} },
    ]);
    const described = anonymiseJoinError(describeError(err, () => true) as ErrorDescription, 'account');
    expect(described.key).toBe('errors.validation');
    expect(described.fields).toEqual({
      email: { key: 'errors.field.invalid_email', values: {} },
      password: { key: 'errors.access.password_too_short', values: { min: 12 } },
      aiProcessing: { key: 'errors.access.ai_choice_required', values: {} },
    });
  });
});

describe('dictionary add form defaults', () => {
  it('starts every check box at the default of the service schema', () => {
    for (const kind of DICTIONARY_KINDS) {
      const shape = (
        KINDS[kind].create as unknown as { shape: Record<string, { parse(v: unknown): unknown }> }
      ).shape;
      const defaults = createDefaults(kind);
      for (const field of CREATE_FIELDS[kind].filter((f) => f.type === 'bool')) {
        expect(defaults[field.name], `${kind}.${field.name}`).toBe(shape[field.name]?.parse(undefined));
      }
    }
    expect(createDefaults('rejection_reason')).toEqual({ visibleToAuthor: true });
  });

  it('sends the starting value when the person leaves the box alone', () => {
    const data = new FormData();
    data.set('code', 'too_early');
    data.set('name.en', 'Too early');
    for (const [name, on] of Object.entries(createDefaults('rejection_reason'))) if (on) data.set(name, 'on');
    expect(createInputFromForm('rejection_reason', data)).toMatchObject({ visibleToAuthor: true });
  });
});

describe('dictionary rows', () => {
  const lookups = {
    companyName: () => 'Alpha',
    stageName: () => 'Review',
  } as unknown as Lookups;
  const text: RowText = {
    duration: (unit, count) => `${count} ${unit}`,
    role: (code) => `role:${code}`,
    escalation: (duration, role) => `[${duration} | ${role}]`,
    holdingWide: 'Whole holding',
  };
  const base = { id: 'e1', active: true, revision: 2, updatedAt: new Date(0) };

  it('builds the escalation from one catalog message, not a hard-coded arrow', () => {
    const sla = {
      ...base,
      stageId: 's1',
      companyId: null,
      durationValue: 3,
      durationUnit: 'working_days',
      escalateToRole: 'chief_of_staff',
    } as unknown as DictionaryEntry;
    const row = entryRow('sla', sla, lookups, 'en', text);
    expect(row.secondary).toBe('[3 working_days | role:chief_of_staff]');
    expect(row.secondary).not.toContain('→');
    expect(row.visibleToAuthor).toBeNull();
  });

  it('carries whether a rejection reason is shown to the author', () => {
    const reason = {
      ...base,
      code: 'too_early',
      name: { en: 'Too early' },
      companyId: null,
      visibleToAuthor: false,
      sortOrder: 0,
    } as unknown as DictionaryEntry;
    expect(entryRow('rejection_reason', reason, lookups, 'en', text).visibleToAuthor).toBe(false);
  });
});

describe('audit table cells', () => {
  it('leaves no separator in front of an id when the entry has no role', () => {
    expect(cellText(null, 'ab12cd34')).toBe('ab12cd34');
    expect(cellText('', 'ab12cd34')).toBe('ab12cd34');
    expect(cellText('Auditor', 'ab12cd34')).toBe('Auditor · ab12cd34');
  });

  it('names record types from the catalog and shows an unknown type as its code', () => {
    const known = (key: string): key is string => key === 'audit.subjects.department';
    expect(subjectTypeLabel('department', known, () => 'Department')).toBe('Department');
    expect(subjectTypeLabel('widget', known, () => 'never')).toBe('widget');
  });

  it('has a word for every record type in English, Russian and Kazakh', () => {
    for (const kind of DICTIONARY_KINDS) expect(AUDIT_SUBJECT_TYPES).toContain(kind);
    for (const locale of ['en', 'ru', 'kk']) {
      const audit = loadMessages(locale, ['audit']).audit as { subjects?: Record<string, string> };
      for (const type of AUDIT_SUBJECT_TYPES) {
        expect(audit.subjects?.[type], `${locale} audit.subjects.${type}`).toEqual(expect.any(String));
      }
    }
  });
});

describe('page titles of refused pages', () => {
  const actor = (roles: Actor['roles'], twoFactorEnabled = true): Actor => ({
    userId: 'u1',
    kind: 'employee',
    locale: 'en',
    twoFactorEnabled,
    roles,
    companyIds: roles.map((r) => r.companyId),
  });
  const role = (code: Actor['roles'][number]['role']): Actor['roles'][number] => ({
    role: code,
    companyId: 'c1',
    businessLineId: null,
    departmentId: null,
    maxConfidentiality: 1,
    scopeCompanyIds: ['c1'],
  });
  const readsAudit = (a: Actor) => canInAnyCompany(a, 'audit.read');

  it('uses the refusal title exactly when the page shows Forbidden', () => {
    expect(showsForbidden(actor([role('author')]), readsAudit)).toBe(true);
    expect(showsForbidden(actor([role('auditor')]), readsAudit)).toBe(false);
    // Signed out, or staff before the second factor: the page redirects instead of refusing.
    expect(showsForbidden(null, readsAudit)).toBe(false);
    expect(showsForbidden(actor([role('protocol_office')], false), () => false)).toBe(false);
  });
});

describe('client action guard', () => {
  it('turns a call that got no answer into an error state', async () => {
    const state = await guardAction(
      () => Promise.reject(new TypeError('Failed to fetch')),
      () => unansweredState<{ status: 'error'; message: string; at: number }>('No answer'),
    );
    expect(state).toMatchObject({ status: 'error', message: 'No answer' });
  });

  it('passes the answer through and lets navigation from the action go on', async () => {
    expect(
      await guardAction(
        () => Promise.resolve(7),
        () => 0,
      ),
    ).toBe(7);
    let redirectError: unknown;
    try {
      redirect('/home');
    } catch (err) {
      redirectError = err;
    }
    await expect(
      guardAction(
        () => Promise.reject(redirectError),
        () => 'swallowed',
      ),
    ).rejects.toBe(redirectError);
  });
});

describe('small parsers', () => {
  it('knows the role codes', () => {
    expect(isRoleCode('auditor')).toBe(true);
    expect(isRoleCode('superuser')).toBe(false);
  });
});
