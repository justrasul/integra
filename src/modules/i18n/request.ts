import { cookies, headers } from 'next/headers';
import { type GetRequestConfigParams, getRequestConfig, type RequestConfig } from 'next-intl/server';
import { logger } from '@/platform/logger';
import { DEFAULT_TIME_ZONE, I18N_DEFAULTS } from './defaults';
import { isValidTimeZone } from './format';
import { messageFallback, onIntlError, requestFormats } from './intl-config';
import { isSupportedLocale } from './locales';
import { loadMessages } from './messages';
import { chosenLocale, LOCALE_COOKIE, resolveLocale } from './negotiate';
import { getDefaultLocaleSource, getUserPreferencesSource, type UserPreferences } from './user-preferences';

// next-intl request configuration (wired in next.config.ts). No locale segment in URLs: the locale
// comes from the signed-in user, else the tema_locale cookie, else Accept-Language, else the
// configured default (settings.defaultLocale), else English.

/** The complete next-intl configuration for one locale and time zone. */
export function buildRequestConfig(locale: string, timeZone: string = DEFAULT_TIME_ZONE): RequestConfig {
  if (!isSupportedLocale(locale)) throw new RangeError(`Unsupported locale: ${locale}`);
  return {
    locale,
    messages: loadMessages(locale),
    // users.time_zone when known; otherwise the draft default (I18N_DEFAULTS, to be approved).
    timeZone: isValidTimeZone(timeZone) ? timeZone : I18N_DEFAULTS.timeZone,
    formats: requestFormats(locale),
    onError: onIntlError,
    getMessageFallback: messageFallback,
  };
}

async function currentUserPreferences(): Promise<UserPreferences | null> {
  const source = getUserPreferencesSource();
  if (!source) return null;
  try {
    return await source();
  } catch (err) {
    // Language must never block a page; fall back to the cookie and the browser.
    logger.warn({ err }, 'i18n: user preferences source failed');
    return null;
  }
}

/** The configured default locale; asked only when nothing the person chose matches. */
async function configuredDefaultLocale(): Promise<string | null> {
  const source = getDefaultLocaleSource();
  if (!source) return null;
  try {
    return await source();
  } catch (err) {
    logger.warn({ err }, 'i18n: default locale source failed');
    return null;
  }
}

/** The locale and time zone of the current request (reads cookies and headers). */
export async function detectRequestLocale(): Promise<{ locale: string; timeZone: string }> {
  const [prefs, cookieStore, headerStore] = await Promise.all([
    currentUserPreferences(),
    cookies(),
    headers(),
  ]);
  const sources = {
    userLocale: prefs?.locale ?? null,
    cookie: cookieStore.get(LOCALE_COOKIE)?.value ?? null,
    acceptLanguage: headerStore.get('accept-language'),
  };
  const locale = chosenLocale(sources) ?? resolveLocale(sources, await configuredDefaultLocale());
  const timeZone = isValidTimeZone(prefs?.timeZone) ? prefs.timeZone : DEFAULT_TIME_ZONE;
  return { locale, timeZone };
}

/**
 * next-intl calls this per request. An explicit locale (getTranslations({ locale })) wins, so server
 * code can render in a recipient's language, e.g. for an e-mail preview.
 */
export async function createRequestConfig(
  params: Pick<GetRequestConfigParams, 'locale'>,
): Promise<RequestConfig> {
  if (params.locale && isSupportedLocale(params.locale)) {
    return buildRequestConfig(params.locale);
  }
  const { locale, timeZone } = await detectRequestLocale();
  return buildRequestConfig(locale, timeZone);
}

export default getRequestConfig(createRequestConfig);
