import { getLocale, getTimeZone } from 'next-intl/server';
import { formatDate, formatDateTime } from '@/modules/i18n';

// Dates are formatted on the server in the reader's language and time zone (the person's setting,
// else the deployment default), because browsers ship little Kazakh formatting data.

export interface RequestFormat {
  locale: string;
  timeZone: string;
  dateTime(value: Date | string | number): string;
  date(value: Date | string | number): string;
}

export async function requestFormat(): Promise<RequestFormat> {
  const [locale, timeZone] = await Promise.all([getLocale(), getTimeZone()]);
  return {
    locale,
    timeZone,
    dateTime: (value) => formatDateTime(value, locale, timeZone, { date: 'medium', time: 'short' }),
    date: (value) => formatDate(value, locale, timeZone, 'medium'),
  };
}
