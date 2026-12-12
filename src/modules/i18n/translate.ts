import { createTranslator, type MessageKeys, type NestedKeyOf } from 'next-intl';
import { isDomainError } from '@/platform/errors';
import { isolate } from './bidi';
import { DEFAULT_TIME_ZONE } from './defaults';
import { isValidTimeZone } from './format';
import { messageFallback, onIntlError, requestFormats } from './intl-config';
import { DEFAULT_LOCALE } from './locales';
import { loadMessages, type Messages } from './messages';
import { matchLocale } from './negotiate';

// Server-side translation for code that is not a React component: notifications, e-mail, the
// future messenger bot, CLI output. React code uses next-intl directly (getTranslations in Server
// Components, useTranslations in Client Components); both read the same catalogs.

/** Every message key, as a dotted path from the namespace: 'office.title', 'errors.generic'. */
export type MessageKey = MessageKeys<Messages, NestedKeyOf<Messages>>;

/** ICU argument values. Format money and dates with format.ts first and pass the string. */
export type MessageValues = Record<string, string | number | Date>;

export interface TranslateOptions {
  /**
   * Wrap string values in FSI…PDI (default true). Plain-text channels have no <bdi>, and ICU
   * MessageFormat 1 does not isolate placeholders, so a right-to-left name could reorder the sentence.
   */
  isolateValues?: boolean;
  /** IANA time zone for {x, date} and {x, time} arguments; default Asia/Almaty (draft). */
  timeZone?: string;
}

type LooseTranslator = (key: string, values?: MessageValues) => string;

const translators = new Map<string, LooseTranslator>();

/** A stored preference may name a locale that no longer exists: fall back like negotiation does. */
function effectiveLocale(locale: string): string {
  return matchLocale(locale) ?? DEFAULT_LOCALE;
}

function translatorFor(locale: string, timeZone: string): LooseTranslator {
  const cacheKey = `${locale}|${timeZone}`;
  let translator = translators.get(cacheKey);
  if (!translator) {
    // The typed translator checks keys against literal catalogs; ours are loaded as a whole and
    // checked through MessageKey instead, so the looser call signature is safe here.
    translator = createTranslator({
      locale,
      messages: loadMessages(locale),
      timeZone,
      formats: requestFormats(locale),
      onError: onIntlError,
      getMessageFallback: messageFallback,
    }) as unknown as LooseTranslator;
    translators.set(cacheKey, translator);
  }
  return translator;
}

function prepareValues(values: MessageValues | undefined, isolateValues: boolean): MessageValues | undefined {
  if (!values || !isolateValues) return values;
  const out: MessageValues = {};
  for (const [name, value] of Object.entries(values)) {
    out[name] = typeof value === 'string' ? isolate(value) : value;
  }
  return out;
}

/**
 * Translates one message: t('ru', 'office.saved', { revision: 3 }). Unknown locales fall back to
 * the closest registry locale, then English; missing keys render as the key and are logged.
 */
export function t(
  locale: string,
  key: MessageKey,
  values?: MessageValues,
  options: TranslateOptions = {},
): string {
  const tag = effectiveLocale(locale);
  const timeZone = isValidTimeZone(options.timeZone) ? options.timeZone : DEFAULT_TIME_ZONE;
  return translatorFor(tag, timeZone)(key, prepareValues(values, options.isolateValues ?? true));
}

/** True when the key names a message (not a namespace) in the source catalog. */
export function hasMessage(key: string): boolean {
  let node: unknown = loadMessages(DEFAULT_LOCALE);
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null || !Object.hasOwn(node, part)) return false;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string';
}

/** Narrows a run-time string (an error code, an audit action) to a message key. */
export function isMessageKey(key: string): key is MessageKey {
  return hasMessage(key);
}

/**
 * The user-facing text of an error. A DomainError carries its message key ('errors.not_found') and
 * values; anything else is unexpected and becomes errors.generic, never the raw exception text.
 */
export function translateError(locale: string, error: unknown, options: TranslateOptions = {}): string {
  if (isDomainError(error) && isMessageKey(error.code)) {
    return t(locale, error.code, error.values, options);
  }
  return t(locale, 'errors.generic', undefined, options);
}
