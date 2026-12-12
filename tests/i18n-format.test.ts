import { describe, expect, it } from 'vitest';
import {
  currencyMinorDigits,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  formatRelative,
  isValidTimeZone,
  minorToDecimal,
} from '../src/modules/i18n';

// Expected strings come from Node 26.15.0 (ICU 78.3, CLDR 48.0, tz 2026e); see
// docs/research/i18n-formatting.md. Russian and Kazakh group with U+00A0 NO-BREAK SPACE.

const NBSP = '\u00a0';
const nb = (s: string) => s.replaceAll(' ', NBSP);
const TZ = 'Asia/Almaty';

describe('minorToDecimal', () => {
  it('converts integer minor units exactly', () => {
    expect(minorToDecimal('123456', 2)).toBe('1234.56');
    expect(minorToDecimal('5', 2)).toBe('0.05');
    expect(minorToDecimal('-123', 2)).toBe('-1.23');
    expect(minorToDecimal('0', 2)).toBe('0.00');
    expect(minorToDecimal('7', 3)).toBe('0.007');
    expect(minorToDecimal(123n, 0)).toBe('123');
  });

  it('keeps amounts beyond Number.MAX_SAFE_INTEGER', () => {
    expect(minorToDecimal('12345678901234567890123', 2)).toBe('123456789012345678901.23');
    expect(minorToDecimal(-(2n ** 70n), 2)).toBe('-11805916207174113034.24');
  });

  it('rejects anything that is not an integer string', () => {
    for (const bad of ['12.5', 'abc', '', ' 1', '1e3', '0x10', '1'.repeat(41)]) {
      expect(() => minorToDecimal(bad, 2), bad).toThrow(RangeError);
    }
  });
});

describe('formatMoney', () => {
  it('formats tenge with the ₸ sign in every real locale', () => {
    expect(formatMoney('123456', 'KZT', 'ru')).toBe(nb('1 234,56 ₸'));
    expect(formatMoney('123456', 'KZT', 'kk')).toBe(nb('1 234,56 ₸'));
    expect(formatMoney('123456', 'KZT', 'en')).toBe('₸1,234.56');
  });

  it('formats huge amounts held as strings or bigint without losing a digit', () => {
    expect(formatMoney('12345678901234567890123', 'KZT', 'ru')).toBe(nb('123 456 789 012 345 678 901,23 ₸'));
    expect(formatMoney(123456789012345678901n, 'KZT', 'en')).toBe('₸1,234,567,890,123,456,789.01');
  });

  it('formats negative and tiny amounts', () => {
    expect(formatMoney('-5', 'KZT', 'ru')).toBe(nb('-0,05 ₸'));
    expect(formatMoney('-150', 'KZT', 'en')).toBe('-₸1.50');
  });

  it('uses the minor-unit digits of each currency', () => {
    expect(currencyMinorDigits('KZT')).toBe(2);
    expect(currencyMinorDigits('JPY')).toBe(0);
    expect(currencyMinorDigits('KWD')).toBe(3);
    expect(formatMoney('1234', 'JPY', 'en')).toBe('¥1,234');
    expect(formatMoney('1999', 'USD', 'ru')).toBe(nb('19,99 $'));
  });

  it('supports showing tiyn only when needed, rounding, and compact notation', () => {
    expect(formatMoney('100000', 'KZT', 'ru', { minor: 'auto' })).toBe(nb('1 000 ₸'));
    expect(formatMoney('100050', 'KZT', 'ru', { minor: 'auto' })).toBe(nb('1 000,50 ₸'));
    expect(formatMoney('100050', 'KZT', 'ru', { minor: 'never' })).toBe(nb('1 001 ₸'));
    expect(formatMoney('-100050', 'KZT', 'ru', { minor: 'never' })).toBe(nb('-1 001 ₸'));
    expect(formatMoney('1860000000000', 'KZT', 'ru', { notation: 'compact' })).toBe(nb('18,6 млрд ₸'));
    expect(formatMoney('1860000000000', 'KZT', 'en', { notation: 'compact' })).toBe('₸18.6bn');
  });

  it('rejects invalid currencies and formats unknown locales like English', () => {
    for (const bad of ['kzt', 'XYZ', 'KZ'])
      expect(() => formatMoney('1', bad, 'ru'), bad).toThrow(RangeError);
    expect(formatMoney('123456', 'KZT', 'fr')).toBe('₸1,234.56');
  });

  it('formats in the pseudo-locales (right-to-left uses Arabic conventions)', () => {
    expect(formatMoney('123456', 'KZT', 'en-XA')).toBe('₸1,234.56');
    expect(formatMoney('123456', 'KZT', 'ar-XB')).toBe(`\u200f1,234.56${NBSP}₸`);
  });
});

describe('formatNumber', () => {
  it('formats numbers and decimal strings per locale', () => {
    expect(formatNumber(1234567.5, 'ru')).toBe(nb('1 234 567,5'));
    expect(formatNumber(1234567.5, 'en')).toBe('1,234,567.5');
    expect(formatNumber('123456789012345678901.5', 'kk')).toBe(nb('123 456 789 012 345 678 901,5'));
    expect(() => formatNumber('1,5', 'ru')).toThrow(RangeError);
  });
});

describe('dates in Asia/Almaty', () => {
  const morning = new Date('2026-12-12T09:05:00Z'); // 14:05 in Almaty (UTC+5 since 2024)

  it('formats dates with each locale’s formatting locale', () => {
    expect(formatDate(morning, 'ru', TZ)).toBe('12 дек. 2026 г.');
    expect(formatDate(morning, 'kk', TZ)).toBe('2026 ж. 12 жел.');
    expect(formatDate(morning, 'en', TZ)).toBe('12 Dec 2026');
    expect(formatDate('2026-12-12T09:05:00Z', 'ru', TZ, 'short')).toBe('12.12.2026');
  });

  it('formats date and time, with a full Russian date', () => {
    expect(formatDateTime(morning, 'ru', TZ)).toBe('12 дек. 2026 г., 14:05');
    expect(formatDateTime(morning, 'kk', TZ)).toBe('2026 ж. 12 жел., 14:05');
    expect(formatDateTime(morning, 'ru', TZ, { date: 'full' })).toBe('суббота, 12 декабря 2026 г. в 14:05');
  });

  it('shifts the calendar day by the reader’s time zone, with the 2024 change to UTC+5', () => {
    expect(formatDate(new Date('2026-12-12T20:00:00Z'), 'en', TZ)).toBe('13 Dec 2026');
    expect(formatDateTime(new Date('2026-12-12T18:30:00Z'), 'en', TZ)).toBe('12 Dec 2026, 23:30');
    // On 1 January 2024 Almaty was still UTC+6.
    expect(formatDateTime(new Date('2024-01-01T18:30:00Z'), 'en', TZ)).toBe('2 Jan 2024, 00:30');
  });

  it('rejects invalid time zones and dates', () => {
    expect(isValidTimeZone(TZ)).toBe(true);
    expect(isValidTimeZone('Mars/Base')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
    expect(() => formatDate(morning, 'ru', 'Mars/Base')).toThrow(RangeError);
    expect(() => formatDate('not a date', 'ru', TZ)).toThrow(RangeError);
  });
});

describe('formatRelative', () => {
  const now = new Date('2026-12-12T12:00:00Z');

  it('uses the largest unit and natural words', () => {
    expect(formatRelative(new Date('2026-12-11T12:00:00Z'), 'kk', now)).toBe('кеше');
    expect(formatRelative(new Date('2026-12-12T09:00:00Z'), 'kk', now)).toBe('3 сағат бұрын');
    expect(formatRelative(new Date('2026-12-12T09:00:00Z'), 'ru', now)).toBe('3 часа назад');
    expect(formatRelative(new Date('2026-12-14T12:00:00Z'), 'en', now)).toBe('in 2 days');
    expect(formatRelative(now, 'en', now)).toBe('now');
    expect(formatRelative(new Date('2026-12-11T12:00:00Z'), 'ru', now, { numeric: 'always' })).toBe(
      '1 день назад',
    );
  });

  it('rounds past and future alike', () => {
    expect(formatRelative(new Date('2026-12-11T00:00:00Z'), 'en', now)).toBe('2 days ago');
    expect(formatRelative(new Date('2026-12-14T00:00:00Z'), 'en', now)).toBe('in 2 days');
  });
});
