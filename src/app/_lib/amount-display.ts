import { formatMoney } from '@/modules/i18n';

// How the card shows its amount (slice 1.3 review): formatted on the server in the reader's language,
// or a catalog note saying why it cannot be. It showed raw minor units with the code before ("150000
// XYZ" for 1 500.00), and bare minor units when the currency was missing.

export type AmountDisplay =
  | { kind: 'money'; text: string }
  | { kind: 'note'; key: 'amountNoCurrency'; values?: undefined }
  | { kind: 'note'; key: 'amountUnknownCurrency'; values: { currency: string } };

/** null when the card has no amount; the note keys are in the intake.card catalog namespace. */
export function amountDisplay(
  amountMinor: string | null | undefined,
  currency: string | null | undefined,
  locale: string,
): AmountDisplay | null {
  if (!amountMinor) return null;
  if (!currency) return { kind: 'note', key: 'amountNoCurrency' };
  try {
    return { kind: 'money', text: formatMoney(amountMinor, currency, locale) };
  } catch {
    return { kind: 'note', key: 'amountUnknownCurrency', values: { currency } };
  }
}
