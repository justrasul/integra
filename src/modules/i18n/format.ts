import { I18N_DEFAULTS } from './defaults';
import { DEFAULT_LOCALE, getLocaleInfo, isSupportedLocale } from './locales';

// Server-side formatting (ADR 0009 §4). Every function takes a registry locale and formats with that
// locale's formatLocale (ru → ru-KZ, kk → kk-KZ, en → en-GB), never with the browser's Intl, because
// desktop Chrome ships almost no Kazakh data. Evidence: docs/research/i18n-formatting.md.
// Unknown locales format like the default locale instead of failing: a stored preference may
// outlive its catalog.

function settingsFor(locale: string) {
  const info = getLocaleInfo(isSupportedLocale(locale) ? locale : DEFAULT_LOCALE);
  return { formatLocale: info.formatLocale, currencyDisplay: info.currencyDisplay };
}

const numberFormats = new Map<string, Intl.NumberFormat>();
const dateFormats = new Map<string, Intl.DateTimeFormat>();
const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

function numberFormat(locale: string, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let nf = numberFormats.get(key);
  if (!nf) {
    nf = new Intl.NumberFormat(locale, options);
    numberFormats.set(key, nf);
  }
  return nf;
}

function dateFormat(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let df = dateFormats.get(key);
  if (!df) {
    df = new Intl.DateTimeFormat(locale, options);
    dateFormats.set(key, df);
  }
  return df;
}

// ---------------------------------------------------------------------------------------------- money

const MINOR_UNITS = /^-?\d{1,40}$/;
const CURRENCY = /^[A-Z]{3}$/;

function supportedCurrencies(): ReadonlySet<string> {
  return new Set(Intl.supportedValuesOf('currency'));
}
let currencies: ReadonlySet<string> | undefined;

/** ISO 4217 minor-unit digits as Intl knows them: KZT 2, JPY 0, KWD 3. */
export function currencyMinorDigits(currency: string): number {
  if (!CURRENCY.test(currency)) throw new RangeError(`Invalid currency code: ${currency}`);
  currencies ??= supportedCurrencies();
  if (!currencies.has(currency)) throw new RangeError(`Unknown currency: ${currency}`);
  return numberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
}

/**
 * Converts an integer amount in minor units to an exact decimal string ("123456" → "1234.56") with
 * BigInt arithmetic, so amounts beyond Number.MAX_SAFE_INTEGER lose nothing.
 */
export function minorToDecimal(minorUnits: string | bigint, digits: number): string {
  if (typeof minorUnits === 'string' && !MINOR_UNITS.test(minorUnits)) {
    throw new RangeError('Money amounts must be integer strings of minor units, e.g. "123450"');
  }
  const value = typeof minorUnits === 'bigint' ? minorUnits : BigInt(minorUnits);
  const negative = value < 0n;
  const digitsOnly = (negative ? -value : value).toString();
  if (digits === 0) return `${negative ? '-' : ''}${digitsOnly}`;
  const padded = digitsOnly.padStart(digits + 1, '0');
  return `${negative ? '-' : ''}${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

export interface MoneyFormatOptions {
  /**
   * Minor units (tiyn): 'always' shows them (exact, the draft default), 'auto' hides ",00" on whole
   * amounts, 'never' rounds to whole units half away from zero.
   */
  minor?: 'always' | 'auto' | 'never';
  /** 'compact' gives "18,6 млрд ₸" for dashboards; never use it where an exact amount matters. */
  notation?: 'standard' | 'compact';
  signDisplay?: 'auto' | 'always' | 'exceptZero' | 'negative';
}

/** Formats an amount held as an integer number of minor units, e.g. ("123456789", "KZT", "ru"). */
export function formatMoney(
  minorUnits: string | bigint,
  currency: string,
  locale: string,
  options: MoneyFormatOptions = {},
): string {
  const decimal = minorToDecimal(minorUnits, currencyMinorDigits(currency));
  const { formatLocale, currencyDisplay } = settingsFor(locale);
  const minor = options.minor ?? I18N_DEFAULTS.moneyMinorUnits;
  const nfOptions: Intl.NumberFormatOptions = {
    style: 'currency',
    currency,
    currencyDisplay,
    signDisplay: options.signDisplay ?? 'auto',
  };
  if (options.notation === 'compact') {
    // Without explicit digits ECMA-402 "compact rounding" drops the fraction above 10 (18.6 → 19).
    nfOptions.notation = 'compact';
    nfOptions.minimumFractionDigits = 0;
    nfOptions.maximumFractionDigits = 1;
  } else if (minor === 'never') {
    nfOptions.minimumFractionDigits = 0;
    nfOptions.maximumFractionDigits = 0;
    nfOptions.roundingMode = 'halfExpand';
  } else if (minor === 'auto') {
    nfOptions.trailingZeroDisplay = 'stripIfInteger';
  }
  // Intl formats decimal strings exactly (ECMA-402 Intl.NumberFormat v3), with no Number round-trip.
  return numberFormat(formatLocale, nfOptions).format(decimal as `${number}`);
}

// --------------------------------------------------------------------------------------------- numbers

/** Formats a number, bigint or decimal string; strings keep their full precision. */
export function formatNumber(
  value: number | bigint | string,
  locale: string,
  options: Intl.NumberFormatOptions = {},
): string {
  if (typeof value === 'string' && !/^-?\d+(\.\d+)?$/.test(value)) {
    throw new RangeError(`Not a decimal number: ${value}`);
  }
  return numberFormat(settingsFor(locale).formatLocale, options).format(
    value as number | bigint | `${number}`,
  );
}

// ----------------------------------------------------------------------------------------------- dates

export type DateStyle = 'full' | 'long' | 'medium' | 'short';

function toDate(value: Date | string | number): Date {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid date: ${String(value)}`);
  return date;
}

/** True for an IANA time zone that Intl accepts. */
export function isValidTimeZone(timeZone: unknown): timeZone is string {
  if (typeof timeZone !== 'string' || timeZone === '') return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone });
    return true;
  } catch {
    return false;
  }
}

function checkedTimeZone(timeZone: string): string {
  if (!isValidTimeZone(timeZone)) throw new RangeError(`Invalid time zone: ${timeZone}`);
  return timeZone;
}

/** A calendar date in the given time zone. Always pass the reader's time zone explicitly. */
export function formatDate(
  date: Date | string | number,
  locale: string,
  timeZone: string,
  style: DateStyle = 'medium',
): string {
  return dateFormat(settingsFor(locale).formatLocale, {
    dateStyle: style,
    timeZone: checkedTimeZone(timeZone),
  }).format(toDate(date));
}

export function formatDateTime(
  date: Date | string | number,
  locale: string,
  timeZone: string,
  style: { date?: DateStyle; time?: 'short' | 'medium' } = {},
): string {
  return dateFormat(settingsFor(locale).formatLocale, {
    dateStyle: style.date ?? 'medium',
    timeStyle: style.time ?? 'short',
    timeZone: checkedTimeZone(timeZone),
  }).format(toDate(date));
}

// -------------------------------------------------------------------------------------- relative time

const UNITS: ReadonlyArray<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
  ['second', 1],
];

/**
 * "3 hours ago", "in 2 days", "yesterday", measured as elapsed time from `now` (pass the request's
 * clock, never read it here). Picks the largest unit that fits at least once.
 */
export function formatRelative(
  date: Date | string | number,
  locale: string,
  now: Date,
  options: { numeric?: 'auto' | 'always' } = {},
): string {
  const seconds = Math.round((toDate(date).getTime() - toDate(now).getTime()) / 1000);
  const abs = Math.abs(seconds);
  const [unit, size] = UNITS.find(([, s]) => abs >= s) ?? ['second', 1];
  const formatLocale = settingsFor(locale).formatLocale;
  const numeric = options.numeric ?? 'auto';
  const key = `${formatLocale}|${numeric}`;
  let rtf = relativeFormats.get(key);
  if (!rtf) {
    rtf = new Intl.RelativeTimeFormat(formatLocale, { numeric });
    relativeFormats.set(key, rtf);
  }
  // Round the magnitude so that past and future round alike (Math.round(-1.5) is -1, not -2).
  const value = Math.round(abs / size) * Math.sign(seconds);
  return rtf.format(value === 0 ? 0 : value, unit);
}
