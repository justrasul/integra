// Public interface of the i18n module (ADR 0009). Other modules import from '@/modules/i18n' only.
//
// Web UI
//   - Server Components: `const t = await getTranslations('office')` from 'next-intl/server'.
//   - Client Components: `useTranslations('office')` from 'next-intl', inside NextIntlClientProvider
//     given `loadMessages(locale, ['office', 'common'])` so only those namespaces reach the browser.
//   - <html lang={locale} dir={dir(locale)}>; render user content inside <bdi>.
//   - Money and dates: formatMoney/formatDate here on the server, pass the strings to the message.
//   - Fonts: import '@/modules/i18n/fonts.css' once in the root layout (see fonts.ts).
// Services, notifications, the messenger bot
//   - t(locale, 'errors.not_found'), translateError(locale, err); string values are bidi-isolated.
// Who is signed in
//   - The access module calls registerUserPreferencesSource() once; request.ts asks it per request.
//   - The config module calls registerDefaultLocaleSource() once (settings.defaultLocale), asked only
//     when neither the person nor their browser names a locale we have.

export { FSI, isolate, isolateLtr, LRI, PDI, RLI, stripIsolates } from './bidi';
export { DEFAULT_TIME_ZONE, I18N_DEFAULTS } from './defaults';
export { FONT_FAMILIES, FONT_STACKS, FONT_SUBSETS, type FontFamilySpec } from './fonts';
export {
  currencyMinorDigits,
  type DateStyle,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatRelative,
  isValidTimeZone,
  type MoneyFormatOptions,
  minorToDecimal,
} from './format';
export { type AppFormats, requestFormats } from './intl-config';
export {
  DEFAULT_LOCALE,
  dir,
  getLocaleInfo,
  isSupportedLocale,
  LOCALE_STATUSES,
  type LocaleDescriptor,
  type LocaleStatus,
  listLocales,
  needsReviewNotice,
  pseudoLocalesEnabled,
} from './locales';
export { loadMessages, type Messages, NAMESPACES, type Namespace } from './messages';
export {
  chosenLocale,
  fallbackLocale,
  LOCALE_COOKIE,
  type LocaleSources,
  localeCookieOptions,
  matchLocale,
  parseAcceptLanguage,
  resolveLocale,
} from './negotiate';
export {
  hasMessage,
  isMessageKey,
  type MessageKey,
  type MessageValues,
  type TranslateOptions,
  t,
  translateError,
} from './translate';
export {
  type DefaultLocaleSource,
  getDefaultLocaleSource,
  registerDefaultLocaleSource,
  registerUserPreferencesSource,
  type UserPreferences,
  type UserPreferencesSource,
} from './user-preferences';
