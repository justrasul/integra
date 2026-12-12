import type { Formats, IntlError } from 'next-intl';
import { logger } from '@/platform/logger';
import { getLocaleInfo } from './locales';

// Configuration shared by the web (request.ts) and by server-side translation (translate.ts), so a
// message renders the same in a page, a notification and the future messenger bot.

/**
 * Named formats for next-intl's formatter (`format.dateTime(d, 'date')`, `{amount, number, kzt}`).
 * They format with the message locale (en, not en-GB). For dates and money prefer format.ts, which
 * uses each locale's formatLocale, and pass the formatted string into the message.
 */
export function requestFormats(locale: string) {
  const { currencyDisplay } = getLocaleInfo(locale);
  return {
    dateTime: {
      date: { dateStyle: 'medium' },
      dateShort: { dateStyle: 'short' },
      dateTime: { dateStyle: 'medium', timeStyle: 'short' },
    },
    number: {
      integer: { maximumFractionDigits: 0 },
      percent: { style: 'percent', maximumFractionDigits: 0 },
      kzt: { style: 'currency', currency: 'KZT', currencyDisplay },
    },
  } satisfies Formats;
}

export type AppFormats = ReturnType<typeof requestFormats>;

/** A missing or broken message must not take a page down; the i18n lint keeps this rare. */
export function onIntlError(error: IntlError): void {
  // Not `code`: the logger redacts fields of that name (access codes).
  logger.warn({ i18n: { reason: error.code, detail: error.message } }, 'i18n message error');
}

/** What is shown when a message cannot be resolved: its full key, never an empty string. */
export function messageFallback(info: { key: string; namespace?: string }): string {
  return info.namespace ? `${info.namespace}.${info.key}` : info.key;
}
