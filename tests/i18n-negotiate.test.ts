import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chosenLocale,
  DEFAULT_LOCALE,
  dir,
  fallbackLocale,
  getLocaleInfo,
  isSupportedLocale,
  LOCALE_COOKIE,
  listLocales,
  localeCookieOptions,
  matchLocale,
  needsReviewNotice,
  parseAcceptLanguage,
  resolveLocale,
} from '../src/modules/i18n';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('locale registry', () => {
  it('lists English first, then the other locales by tag', () => {
    expect(listLocales().map((l) => l.tag)).toEqual(['en', 'ar-XB', 'en-XA', 'kk', 'ru']);
    expect(DEFAULT_LOCALE).toBe('en');
    expect(getLocaleInfo('en').status).toBe('source');
  });

  it('describes formatting, direction and review status per locale', () => {
    expect(getLocaleInfo('ru').formatLocale).toBe('ru-KZ');
    expect(getLocaleInfo('kk').formatLocale).toBe('kk-KZ');
    expect(getLocaleInfo('kk').nativeName).toBe('Қазақша');
    expect(dir('ar-XB')).toBe('rtl');
    expect(dir('ru')).toBe('ltr');
    expect(dir('xx')).toBe('ltr');
    expect(needsReviewNotice('ru')).toBe(true);
    expect(needsReviewNotice('kk')).toBe(true);
    expect(needsReviewNotice('en')).toBe(false);
    expect(() => getLocaleInfo('fr')).toThrow(RangeError);
  });

  it('hides pseudo-locales in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    expect(listLocales().map((l) => l.tag)).toEqual(['en', 'kk', 'ru']);
    expect(isSupportedLocale('en-XA')).toBe(false);
    expect(matchLocale('en-XA')).toBe('en');
    expect(resolveLocale({ cookie: 'ar-XB' })).toBe('en');
  });
});

describe('matchLocale', () => {
  it('matches exactly, then by language', () => {
    expect(matchLocale('ru')).toBe('ru');
    expect(matchLocale('ru-RU')).toBe('ru');
    expect(matchLocale('KK-kz')).toBe('kk');
    expect(matchLocale('kk-Cyrl-KZ')).toBe('kk');
    expect(matchLocale('en-US')).toBe('en');
    expect(matchLocale('en-XA')).toBe('en-XA');
  });

  it('returns undefined for unknown or malformed tags', () => {
    expect(matchLocale('fr')).toBeUndefined();
    expect(matchLocale('!!')).toBeUndefined();
    expect(matchLocale('')).toBeUndefined();
    expect(matchLocale(null)).toBeUndefined();
  });
});

describe('parseAcceptLanguage', () => {
  it('orders ranges by quality, then by position', () => {
    expect(parseAcceptLanguage('kk-KZ,kk;q=0.9,ru;q=0.8,en;q=0.7')).toEqual(['kk-KZ', 'kk', 'ru', 'en']);
    expect(parseAcceptLanguage('en;q=0.5, ru;q=0.9, kk')).toEqual(['kk', 'ru', 'en']);
    expect(parseAcceptLanguage('ru;q=0.8, kk;q=0.8')).toEqual(['ru', 'kk']);
  });

  it('drops wildcards, q=0 and invalid weights', () => {
    expect(parseAcceptLanguage('*, ru;q=0, kk;q=abc, en;q=2, fr;q=0.1')).toEqual(['fr']);
    expect(parseAcceptLanguage('')).toEqual([]);
    expect(parseAcceptLanguage(undefined)).toEqual([]);
  });

  it('bounds the work done on hostile headers', () => {
    const header = Array.from({ length: 500 }, (_, i) => `x${i};q=0.5`).join(',');
    expect(parseAcceptLanguage(header).length).toBeLessThanOrEqual(32);
    // Only the first 1024 characters are read, so a range after them is never seen.
    expect(parseAcceptLanguage(`${'a'.repeat(2000)},ru`)).not.toContain('ru');
  });
});

describe('resolveLocale', () => {
  it('prefers the user, then the cookie, then Accept-Language, then English', () => {
    const all = { userLocale: 'kk', cookie: 'ru', acceptLanguage: 'en' };
    expect(resolveLocale(all)).toBe('kk');
    expect(resolveLocale({ ...all, userLocale: null })).toBe('ru');
    expect(resolveLocale({ acceptLanguage: 'fr-FR,ru-KZ;q=0.8,en;q=0.5' })).toBe('ru');
    expect(resolveLocale({})).toBe('en');
  });

  it('skips values that match no locale', () => {
    expect(resolveLocale({ userLocale: 'fr', cookie: 'xx', acceptLanguage: 'de, kk;q=0.3' })).toBe('kk');
  });

  it('uses the configured default only when the person and their browser name nothing we have', () => {
    expect(resolveLocale({}, 'kk')).toBe('kk');
    expect(resolveLocale({ acceptLanguage: 'fr-FR, de;q=0.5' }, 'ru')).toBe('ru');
    expect(resolveLocale({ cookie: 'en' }, 'kk')).toBe('en');
    expect(resolveLocale({ userLocale: 'ru' }, 'kk')).toBe('ru');
    expect(chosenLocale({ acceptLanguage: 'fr' })).toBeUndefined();
  });

  it('never falls back to an unknown or pseudo-locale default', () => {
    expect(resolveLocale({}, 'fr')).toBe('en');
    expect(resolveLocale({}, 'en-XA')).toBe('en');
    expect(fallbackLocale('ar-XB')).toBeUndefined();
    expect(fallbackLocale('kk-KZ')).toBe('kk');
    expect(fallbackLocale(null)).toBeUndefined();
  });

  it('never picks a pseudo-locale from the browser, but honours an explicit choice', () => {
    expect(resolveLocale({ acceptLanguage: 'en-XA, ru;q=0.5' })).toBe('ru');
    expect(resolveLocale({ acceptLanguage: 'ar-XB' })).toBe('en');
    expect(resolveLocale({ cookie: 'ar-XB' })).toBe('ar-XB');
  });
});

describe('locale cookie', () => {
  it('is HttpOnly, same-site and secure in production', () => {
    expect(LOCALE_COOKIE).toBe('tema_locale');
    expect(localeCookieOptions()).toMatchObject({
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: false,
    });
    vi.stubEnv('NODE_ENV', 'production');
    expect(localeCookieOptions().secure).toBe(true);
  });
});
