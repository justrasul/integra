import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  hasMessage,
  isolate,
  listLocales,
  loadMessages,
  NAMESPACES,
  registerDefaultLocaleSource,
  registerUserPreferencesSource,
  stripIsolates,
  t,
  translateError,
} from '../src/modules/i18n';
import { buildRequestConfig, createRequestConfig } from '../src/modules/i18n/request';
import { DomainError } from '../src/platform/errors';

// request.ts reads cookies and headers through next/headers, which only works inside a Next.js
// request; the test stands in for it.
const request = vi.hoisted(() => ({ cookie: undefined as string | undefined, acceptLanguage: '' }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === 'tema_locale' && request.cookie ? { name, value: request.cookie } : undefined,
  }),
  headers: async () =>
    new Headers(request.acceptLanguage ? { 'accept-language': request.acceptLanguage } : {}),
}));

afterEach(() => {
  request.cookie = undefined;
  request.acceptLanguage = '';
  registerUserPreferencesSource(null);
  registerDefaultLocaleSource(null);
});

function keysOf(value: unknown, prefix = ''): string[] {
  if (typeof value === 'string') return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) =>
    keysOf(v, prefix ? `${prefix}.${k}` : k),
  );
}

describe('loadMessages', () => {
  it('gives every locale the full key set of English', () => {
    const english = keysOf(loadMessages('en')).sort();
    expect(english.length).toBeGreaterThan(300);
    for (const { tag } of listLocales()) {
      expect(keysOf(loadMessages(tag)).sort(), tag).toEqual(english);
    }
  });

  it('returns the locale’s own texts', () => {
    expect(loadMessages('en').nav.home).toBe('Home');
    expect(loadMessages('ru').nav.home).toBe('Главная');
    expect(loadMessages('kk').nav.home).toBe('Басты бет');
    expect(loadMessages('en-XA').nav.home).toBe('[Ĥööméé]');
  });

  it('returns only the namespaces asked for, e.g. for a Client Component', () => {
    const picked = loadMessages('ru', ['nav', 'errors']);
    expect(Object.keys(picked).sort()).toEqual(['errors', 'nav']);
    expect(NAMESPACES).toContain('office');
  });

  it('rejects unsupported locales and unknown namespaces', () => {
    expect(() => loadMessages('fr')).toThrow(RangeError);
    expect(() => loadMessages('ru', ['nope' as never])).toThrow(RangeError);
  });

  it('caches frozen catalogs', () => {
    const ru = loadMessages('ru');
    expect(loadMessages('ru')).toBe(ru);
    expect(Object.isFrozen(ru)).toBe(true);
    expect(Object.isFrozen(ru.nav)).toBe(true);
  });
});

describe('t (server-side translation)', () => {
  it('translates with plurals per locale', () => {
    const remaining = 'auth.twoFactor.backupCodes.remaining';
    expect(t('en', remaining, { count: 1 })).toBe('1 backup code left');
    expect(t('ru', remaining, { count: 1 })).toBe('Остался 1 резервный код');
    expect(t('ru', remaining, { count: 3 })).toBe('Осталось 3 резервных кода');
    expect(t('ru', remaining, { count: 5 })).toBe('Осталось 5 резервных кодов');
    expect(t('kk', remaining, { count: 5 })).toBe('5 резервтік код қалды');
  });

  it('isolates string values so right-to-left names cannot reorder the sentence', () => {
    expect(t('ru', 'nav.signedInAs', { name: 'שלום' })).toBe(`Вы вошли как ${isolate('שלום')}`);
    expect(t('ru', 'nav.signedInAs', { name: 'Admin' }, { isolateValues: false })).toBe('Вы вошли как Admin');
    expect(stripIsolates(t('en', 'nav.signedInAs', { name: 'Admin' }))).toBe('Signed in as Admin');
  });

  it('falls back to the closest locale, then English', () => {
    expect(t('ru-RU', 'nav.home')).toBe('Главная');
    expect(t('fr', 'nav.home')).toBe('Home');
  });

  it('renders a missing key as the key instead of failing', () => {
    // A key computed at run time that the catalogs do not have.
    expect(t('en', 'nav.nope' as never)).toBe('nav.nope');
    expect(hasMessage('nav.home')).toBe(true);
    expect(hasMessage('nav')).toBe(false);
    expect(hasMessage('nav.nope')).toBe(false);
  });

  it('type-checks keys against the English catalog', () => {
    // @ts-expect-error: not a key of the catalogs
    expect(t('en', 'nav.doesNotExist')).toBe('nav.doesNotExist');
  });
});

describe('translateError', () => {
  it('translates a DomainError by its code and values', () => {
    expect(translateError('ru', new DomainError('errors.not_found'))).toBe(
      'Не найдено. Возможно, запись удалена или у вас нет к ней доступа.',
    );
    expect(translateError('en', new DomainError('errors.field.too_long', { max: 2 }))).toBe(
      'Too long: at most 2 characters.',
    );
  });

  it('never shows the text of an unexpected error', () => {
    const generic = 'Something went wrong. Try again. If it happens again, tell the protocol office.';
    expect(translateError('en', new Error('db password=secret'))).toBe(generic);
    expect(translateError('en', new DomainError('errors.unknown_code'))).toBe(generic);
    expect(translateError('en', 'a string')).toBe(generic);
  });
});

describe('next-intl request configuration', () => {
  it('builds the configuration for each locale', async () => {
    for (const locale of ['en', 'ru', 'kk']) {
      const config = await createRequestConfig({ locale });
      expect(config.locale).toBe(locale);
      expect(config.messages).toBe(loadMessages(locale));
      expect(config.timeZone).toBe('Asia/Almaty');
      expect(config.formats?.number?.kzt).toMatchObject({ style: 'currency', currency: 'KZT' });
    }
  });

  it('replaces an invalid stored time zone with the default and rejects unknown locales', () => {
    expect(buildRequestConfig('ru', 'Mars/Base').timeZone).toBe('Asia/Almaty');
    expect(buildRequestConfig('ru', 'Asia/Aqtau').timeZone).toBe('Asia/Aqtau');
    expect(() => buildRequestConfig('fr')).toThrow(RangeError);
  });

  it('detects the locale from the cookie, then Accept-Language, then English', async () => {
    expect((await createRequestConfig({})).locale).toBe('en');
    request.acceptLanguage = 'kk-KZ,kk;q=0.9,ru;q=0.8';
    expect((await createRequestConfig({})).locale).toBe('kk');
    request.cookie = 'ru';
    const config = await createRequestConfig({});
    expect(config.locale).toBe('ru');
    expect((config.messages as ReturnType<typeof loadMessages>).nav.home).toBe('Главная');
  });

  it('prefers the signed-in user’s locale and time zone', async () => {
    request.cookie = 'ru';
    registerUserPreferencesSource(async () => ({ locale: 'kk', timeZone: 'Asia/Aqtobe' }));
    const config = await createRequestConfig({});
    expect(config.locale).toBe('kk');
    expect(config.timeZone).toBe('Asia/Aqtobe');
  });

  it('keeps working when the user lookup fails', async () => {
    request.cookie = 'ru';
    registerUserPreferencesSource(() => {
      throw new Error('session store down');
    });
    expect((await createRequestConfig({})).locale).toBe('ru');
  });

  it('falls back to the configured default language, and asks for it only then', async () => {
    const source = vi.fn(async () => 'kk');
    registerDefaultLocaleSource(source);
    request.acceptLanguage = 'fr-FR,de;q=0.8';
    expect((await createRequestConfig({})).locale).toBe('kk');
    request.cookie = 'ru';
    expect((await createRequestConfig({})).locale).toBe('ru');
    expect(source).toHaveBeenCalledTimes(1);
  });

  it('ignores a configured default that is not offered, or a source that fails', async () => {
    registerDefaultLocaleSource(() => 'en-XA');
    expect((await createRequestConfig({})).locale).toBe('en');
    registerDefaultLocaleSource(() => {
      throw new Error('settings unavailable');
    });
    expect((await createRequestConfig({})).locale).toBe('en');
  });

  it('lets an explicit locale win, e.g. to render in a recipient’s language', async () => {
    request.cookie = 'ru';
    expect((await createRequestConfig({ locale: 'kk' })).locale).toBe('kk');
    expect((await createRequestConfig({ locale: 'fr' })).locale).toBe('ru');
  });
});
