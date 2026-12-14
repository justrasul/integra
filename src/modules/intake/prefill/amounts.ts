import { type Token, tokenize } from './tokens';

// Amounts in the author's text (docs/plans/stage-1.md slice 1.3 "Rule prefill"): a number, an optional
// scale word and a currency, in Russian, Kazakh or English. Pure and table-driven: the tables below are
// the whole vocabulary, as regular expressions over one lower-case token. A number without a currency
// is never an amount ("2 plants", "15 workers"), so the card is only prefilled when the currency is
// named. Amounts are minor units as a decimal string, computed with BigInt (no floating point); the
// number of minor digits of a currency comes from the runtime's ISO 4217 data (Intl), the same source
// the money formatter uses (src/modules/i18n/format.ts).

/**
 * Scale words: a power of ten. Each word is listed with its case endings (Russian and Kazakh), never as
 * an open stem, so an adjective such as "миллионный" is not a scale (slice 1.3 review). The single
 * letters k, m and b count only after a currency sign or code ("$2.5m", "USD 3m"): "5 m" is metres.
 */
export const SCALE_WORDS: readonly { exponent: number; pattern: RegExp }[] = [
  {
    exponent: 3,
    pattern:
      /^(?:тыс|тысяч[аиуе]?|тысячей|тысячами?|тысячах|мың(?:ға|нан|ды|ның|мен|да)?|thousand|thousands)$/u,
  },
  {
    exponent: 6,
    pattern: /^(?:млн|миллион(?:а|ов|у|ам|ами|ах|ом|ы|е|ға|нан|ды|ның|мен|да)?|million|millions|mln|mn)$/u,
  },
  {
    exponent: 9,
    pattern: /^(?:млрд|миллиард(?:а|ов|у|ам|ами|ах|ом|ы|е|қа|тан|ты|тың|пен|та)?|billion|billions|bn)$/u,
  },
  {
    exponent: 12,
    pattern: /^(?:трлн|триллион(?:а|ов|у|ам|ами|ах|ом|ы|е|ға|нан|ды|ның|мен|да)?|trillion|trillions|tn)$/u,
  },
];

/** k, m, b: scales only right after a currency sign or code (see SCALE_WORDS). */
const SCALE_LETTERS: Readonly<Record<string, number>> = { k: 3, m: 6, b: 9 };

/**
 * Currency words, codes and signs, with their ISO 4217 code. Words are listed with their case endings
 * and the Kazakh "-лық/-лік" form ("15 млн теңгелік жоба"); an adjective such as "долларовых",
 * "европейских" or "еуропалық" and a compound such as "евровагонов" are not currencies (slice 1.3
 * review).
 */
export const CURRENCY_WORDS: readonly { currency: string; pattern: RegExp }[] = [
  { currency: 'KZT', pattern: /^(?:₸|kzt|тг|тенге|теңге(?:ге|ден|ні|нің|мен|де|лік)?|tenge)$/u },
  {
    currency: 'USD',
    pattern: /^(?:\$|usd|доллар(?:а|ов|у|ам|ами|ах|ом|ы|е|ға|дан|ды|дың|мен|да|лық)?|dollar|dollars)$/u,
  },
  { currency: 'EUR', pattern: /^(?:€|eur|евро|еуро(?:ға|дан|ны|ның|мен|да|лық)?|euro|euros)$/u },
  {
    currency: 'RUB',
    pattern:
      /^(?:₽|rub|руб|рубл(?:ь|я|ей|ю|ям|ями|ях|ём|ем|и|е|ьге|ьден|ьді|ьдің|ьмен|ьде|ьдік)|rouble|roubles|ruble|rubles)$/u,
  },
];

/** Currencies that may stand before the number: signs and codes ("$2.5 million", "KZT 15 000 000"). */
const LEADING_CURRENCY = /^(?:[$€₽₸]|kzt|usd|eur|rub)$/u;

/** Words that open a range before its first number ("от 10 до 15", "from 10 to 15", "between"). */
const RANGE_OPEN = /^(?:от|from|between)$/u;
/** Words between the two numbers of a range ("10 до 15", "10 to 15", "10 and 15", "10 по 15"). */
const RANGE_JOIN = /^(?:до|по|to|and|и)$/u;
/** A dash between two numbers of a range: "10–15", "10 - 15". */
const RANGE_DASH = /^[\s\u00A0\u202F\u2009]*[–—-][\s\u00A0\u202F\u2009]*$/u;

/** Longest amount the card accepts: 18 digits of minor units (tema.is_card_fields). */
const MAX_MINOR_DIGITS = 18;

export interface AmountMatch {
  /** Minor units as a decimal string, no leading zero. */
  amountMinor: string;
  /** ISO 4217 code. */
  currency: string;
  /** Offsets of the phrase in the text (end exclusive). */
  start: number;
  end: number;
}

function scaleOf(token: Token | undefined, afterCurrency: boolean): number | null {
  if (!token || token.kind === 'number') return null;
  const word = SCALE_WORDS.find((s) => s.pattern.test(token.norm))?.exponent;
  if (word !== undefined) return word;
  return afterCurrency ? (SCALE_LETTERS[token.norm] ?? null) : null;
}

/**
 * True when the number at `i` (its amount phrase starting at token `first`) is one end of a range:
 * "от 10 до 15 млн тенге", "10–15 млн тенге", "$10–15 million". A range is not one amount, so the card
 * is left for the author (slice 1.3 review: the upper end was taken).
 */
function inRange(text: string, tokens: readonly Token[], first: number, i: number): boolean {
  const before = tokens[first - 1];
  const num = tokens[i] as Token;
  const after = tokens[i + 1];
  if (before?.kind === 'word' && RANGE_OPEN.test(before.norm)) return true;
  if (before?.kind === 'word' && RANGE_JOIN.test(before.norm) && tokens[first - 2]?.kind === 'number')
    return true;
  if (before?.kind === 'number' && RANGE_DASH.test(text.slice(before.end, (tokens[first] as Token).start)))
    return true;
  return after?.kind === 'number' && RANGE_DASH.test(text.slice(num.end, after.start));
}

function currencyOf(token: Token | undefined): string | null {
  if (!token || token.kind === 'number') return null;
  return CURRENCY_WORDS.find((c) => c.pattern.test(token.norm))?.currency ?? null;
}

/**
 * Only spaces between two tokens, at most two, after a word also its abbreviation dot: "15 млн",
 * "15млн", "$15", "тыс. тенге".
 */
function next(text: string, left: Token, right: Token | undefined): right is Token {
  if (!right) return false;
  const gap = text.slice(left.end, right.start);
  const dot = left.kind === 'word' && gap.startsWith('.') ? 1 : 0;
  return gap.length - dot <= 2 && /^[\s\u00A0\u202F\u2009]*$/.test(gap.slice(dot));
}

/** Minor digits of a currency from the runtime's ISO 4217 data; null when the runtime does not know it. */
export function minorDigits(currency: string): number | null {
  try {
    return (
      new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ??
      null
    );
  } catch {
    return null;
  }
}

/** The decimal number of a token: integer digits and fraction digits, separators removed. */
export function parseNumber(raw: string): { integer: string; fraction: string } | null {
  const compact = raw.replace(/[\s\u00A0\u202F\u2009]/g, '');
  let m = /^([1-9]\d{0,2}(?:,\d{3})+)(?:\.(\d+))?$/.exec(compact);
  if (m) return { integer: (m[1] as string).replaceAll(',', ''), fraction: m[2] ?? '' };
  m = /^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d+))?$/.exec(compact);
  if (m) return { integer: (m[1] as string).replaceAll('.', ''), fraction: m[2] ?? '' };
  m = /^(\d+)(?:[.,](\d+))?$/.exec(compact);
  if (m) return { integer: m[1] as string, fraction: m[2] ?? '' };
  return null;
}

/**
 * integer.fraction × 10^exponent as an integer decimal string, rounded half up; null when it has more
 * than MAX_MINOR_DIGITS digits.
 */
export function scaleDecimal(integer: string, fraction: string, exponent: number): string | null {
  const kept = fraction.slice(0, exponent).padEnd(exponent, '0');
  let value = BigInt(`${integer}${kept}`);
  const dropped = fraction.slice(exponent);
  if (dropped !== '' && Number(dropped[0]) >= 5) value += 1n;
  const digits = value.toString();
  return digits.length > MAX_MINOR_DIGITS ? null : digits;
}

/** Every amount with a currency in the text, in order. */
export function findAmounts(text: string): AmountMatch[] {
  const tokens = tokenize(text);
  const found: AmountMatch[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const num = tokens[i] as Token;
    if (num.kind !== 'number') continue;
    const before = tokens[i - 1];
    const leading =
      before && before.kind !== 'number' && LEADING_CURRENCY.test(before.norm) && next(text, before, num)
        ? currencyOf(before)
        : null;
    if (num.attached && !(leading && before?.kind === 'sign')) continue;
    const parsed = parseNumber(num.raw);
    if (!parsed) continue;
    let j = i + 1;
    let end = num.end;
    let exponent = 0;
    const scaleToken = tokens[j];
    if (next(text, num, scaleToken)) {
      const scale = scaleOf(scaleToken, leading !== null);
      if (scale !== null) {
        exponent = scale;
        end = scaleToken.end;
        j += 1;
      }
    }
    let currency = leading;
    const last = tokens[j - 1] as Token;
    const currencyToken = tokens[j];
    if (currency === null && next(text, last, currencyToken)) {
      currency = currencyOf(currencyToken);
      if (currency !== null) end = currencyToken.end;
    }
    if (currency === null) continue;
    const first = leading && before ? i - 1 : i;
    if (inRange(text, tokens, first, i)) {
      i = Math.max(i, j - 1);
      continue;
    }
    const digits = minorDigits(currency);
    if (digits === null) continue;
    const amountMinor = scaleDecimal(parsed.integer, parsed.fraction, exponent + digits);
    if (amountMinor === null) continue;
    found.push({ amountMinor, currency, start: leading && before ? before.start : num.start, end });
    i = Math.max(i, j - 1);
  }
  return found;
}

/** The first amount with a currency, or null. */
export function prefillAmount(text: string): AmountMatch | null {
  return findAmounts(text)[0] ?? null;
}
