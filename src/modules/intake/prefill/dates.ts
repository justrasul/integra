import { CURRENCY_WORDS, SCALE_WORDS } from './amounts';
import { type Token, tokenize } from './tokens';

// Dates and periods in the author's text (docs/plans/stage-1.md slice 1.3 "Rule prefill"): an exact day,
// or a month, quarter, half-year or year, in Russian, Kazakh or English ("до марта 2027", "2027 жылдың
// наурызына дейін", "by Q1 2027"). Pure and table-driven: no clock is read, so a period needs its year
// ("в марте" alone is not a date). A period resolves to its last day: the card's timeline date is a
// deadline, and the author sees and edits it before confirming. Day-first numeric dates (15.03.2027,
// 15/03/2027) and ISO dates (2027-03-15) are accepted; a date that does not exist is not.

/** Month names by number: Russian stems with case endings, English names and short forms, Kazakh names. */
export const MONTH_WORDS: readonly RegExp[] = [
  /^(?:январ\p{L}*|jan|january|қаңтар\p{L}*)$/u,
  /^(?:феврал\p{L}*|feb|february|ақпан\p{L}*)$/u,
  /^(?:март\p{L}*|mar|march|наурыз\p{L}*)$/u,
  /^(?:апрел\p{L}*|apr|april|сәуір\p{L}*)$/u,
  /^(?:май|мая|мае|may|мамыр\p{L}*)$/u,
  /^(?:июн\p{L}*|jun|june|маусым\p{L}*)$/u,
  /^(?:июл\p{L}*|jul|july|шілде\p{L}*)$/u,
  /^(?:август\p{L}*|aug|august|тамыз\p{L}*)$/u,
  /^(?:сентябр\p{L}*|sep|sept|september|қыркүйек\p{L}*)$/u,
  /^(?:октябр\p{L}*|oct|october|қазан\p{L}*)$/u,
  /^(?:ноябр\p{L}*|nov|november|қараша\p{L}*)$/u,
  /^(?:декабр\p{L}*|dec|december|желтоқсан\p{L}*)$/u,
];

/** Ordinals 1 to 4 as words or Roman numerals (quarters; halves use 1 and 2). */
export const ORDINAL_WORDS: readonly RegExp[] = [
  /^(?:i|перв\p{L}*|first|бірінші)$/u,
  /^(?:ii|втор\p{L}*|second|екінші)$/u,
  /^(?:iii|трет\p{L}*|third|үшінші)$/u,
  /^(?:iv|четв[её]рт\p{L}*|fourth|төртінші)$/u,
];

/** Ordinal endings written after a digit: 1st, 1-й, 1-ші. */
const ORDINAL_SUFFIX = /^(?:st|nd|rd|th|й|ый|ий|го|е|ое|ші|шы|інші|ыншы)$/u;
const QUARTER_WORD = /^(?:квартал\p{L}*|quarter|тоқсан\p{L}*)$/u;
const HALF_WORD = /^(?:полугоди\p{L}*|half|жартыжылды\p{L}*)$/u;
const QUARTER_LETTER = /^q$/u;
const HALF_LETTER = /^h$/u;
const OF_WORD = /^(?:of)$/u;
/** Words for "year" after a number: года, году, г., жылы, жылдың, жылға, ж. */
const YEAR_WORD = /^(?:год\p{L}*|г|жыл\p{L}*|ж)$/u;
/**
 * A word before a bare year that makes it a deadline: до 2027, к 2027 году, by 2027. A bare year needs
 * a deadline word, before it or after it (2028 жылға дейін): "в 2010 году", "founded in 2010", "с 2026
 * по 2028 год" name a year, not a deadline (slice 1.3 review).
 */
const YEAR_CONTEXT = /^(?:до|к|by|until|before)$/u;
/** Deadline words kept in the phrase: "до", "by", and Kazakh "дейін" or "қарай" after the period. */
const DEADLINE_BEFORE = /^(?:до|к|by|until|before|not)$/u;
const DEADLINE_AFTER = /^(?:дейін|шейін|қарай|deadline)$/u;
/** "The end of" between a deadline word and its year: до конца 2028 года, by the end of 2028, 2028 жылдың соңына дейін. */
const END_WORD = /^(?:конца|концу|end|соңына|аяғына)$/u;
const THE_WORD = /^(?:the)$/u;
/**
 * Words after a number that make it a quantity, not a year: "до 2050 тонн", "by 2030 units". Units and
 * counted things, as whole words with their case endings; currency and scale words are refused through
 * the amount tables.
 */
const UNIT_WORD =
  /^(?:т|тонн[аыуе]?|тоннами?|тоннах|тонна(?:ға|дан|ны|ның|мен|да)?|tons?|tonnes?|кг|kg|шт|штук[аиу]?|штуками?|штуках|units?|pieces?|pcs|экземпляр(?:а|ов|ы|ами)?|copies|вагон(?:а|ов|ы|ами)?|wagons?|человек|people|га|ha|км|km|м|m|метр(?:а|ов|ы)?|metres?|meters?|литр(?:а|ов|ы)?|litres?|liters?|баррел(?:ь|я|ей)|barrels?)$/u;

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export type DateKind = 'day' | 'month' | 'quarter' | 'half' | 'year';

export interface DateMatch {
  /** YYYY-MM-DD: the day, or the last day of the period. */
  date: string;
  kind: DateKind;
  /** Offsets of the phrase in the text (end exclusive), deadline words included. */
  start: number;
  end: number;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** YYYY-MM-DD when the day exists, else null. */
export function dayOf(year: number, month: number, day: number): string | null {
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12) return null;
  if (day < 1 || day > lastDayOfMonth(year, month)) return null;
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

function endOfMonth(year: number, month: number): string | null {
  return dayOf(year, month, lastDayOfMonth(year, month));
}

function yearOf(token: Token | undefined): number | null {
  if (token?.kind !== 'number' || !/^\d{4}$/.test(token.raw)) return null;
  const year = Number(token.raw);
  return year >= MIN_YEAR && year <= MAX_YEAR ? year : null;
}

function smallNumber(token: Token | undefined, max: number): number | null {
  if (token?.kind !== 'number' || !/^\d{1,2}$/.test(token.raw)) return null;
  const n = Number(token.raw);
  return n >= 1 && n <= max ? n : null;
}

function monthOf(token: Token | undefined): number | null {
  if (token?.kind !== 'word') return null;
  const i = MONTH_WORDS.findIndex((p) => p.test(token.norm));
  return i < 0 ? null : i + 1;
}

function ordinalOf(token: Token | undefined, max: number): number | null {
  if (token?.kind !== 'word') return null;
  const i = ORDINAL_WORDS.findIndex((p) => p.test(token.norm));
  return i < 0 || i + 1 > max ? null : i + 1;
}

function is(token: Token | undefined, pattern: RegExp): token is Token {
  return token !== undefined && token.kind === 'word' && pattern.test(token.norm);
}

/** A sequence of tokens with nothing but spacing and light punctuation between them. */
function close(text: string, tokens: readonly Token[], from: number, count: number): boolean {
  for (let k = from; k < from + count - 1; k++) {
    const left = tokens[k];
    const right = tokens[k + 1];
    if (!left || !right) return false;
    const gap = text.slice(left.end, right.start);
    if (gap.length > 3 || !/^[\s ,.–-]*$/.test(gap)) return false;
  }
  return true;
}

interface Hit {
  date: string;
  kind: DateKind;
  /** Tokens used, from index `at`. */
  length: number;
}

/** One pattern: tries the tokens at index `at`, returns a hit or null. */
type Rule = (tokens: readonly Token[], at: number) => Hit | null;

const periodEnd = (kind: 'quarter' | 'half', year: number, n: number): string | null =>
  kind === 'quarter' ? endOfMonth(year, n * 3) : endOfMonth(year, n * 6);

/** Quarter or half: "Q1 2027", "1Q 2027", "1st quarter of 2027", "I квартал 2027", "2027 жылдың 1-тоқсаны". */
function periodRules(kind: 'quarter' | 'half', letter: RegExp, word: RegExp, max: number): Rule[] {
  const hit = (year: number | null, n: number | null, length: number): Hit | null => {
    if (year === null || n === null) return null;
    const date = periodEnd(kind, year, n);
    return date ? { date, kind, length } : null;
  };
  return [
    // Q1 2027, H1 2027
    (t, i) => (is(t[i], letter) ? hit(yearOf(t[i + 2]), smallNumber(t[i + 1], max), 3) : null),
    // 1Q 2027
    (t, i) => (is(t[i + 1], letter) ? hit(yearOf(t[i + 2]), smallNumber(t[i], max), 3) : null),
    // 1st quarter (of) 2027, 1-й квартал 2027 года
    (t, i) => {
      const n = smallNumber(t[i], max);
      if (n === null) return null;
      let k = i + 1;
      if (is(t[k], ORDINAL_SUFFIX)) k += 1;
      if (!is(t[k], word)) return null;
      k += 1;
      if (is(t[k], OF_WORD)) k += 1;
      return hit(yearOf(t[k]), n, k - i + 1);
    },
    // first quarter (of) 2027, I квартал 2027
    (t, i) => {
      const n = ordinalOf(t[i], max);
      if (n === null || !is(t[i + 1], word)) return null;
      let k = i + 2;
      if (is(t[k], OF_WORD)) k += 1;
      return hit(yearOf(t[k]), n, k - i + 1);
    },
    // 2027 жылдың 1-тоқсаны, 2027 жылдың бірінші тоқсаны
    (t, i) => {
      const year = yearOf(t[i]);
      if (year === null) return null;
      let k = i + 1;
      if (is(t[k], YEAR_WORD)) k += 1;
      const n = smallNumber(t[k], max) ?? ordinalOf(t[k], max);
      if (n === null) return null;
      k += 1;
      if (is(t[k], ORDINAL_SUFFIX)) k += 1;
      return is(t[k], word) ? hit(year, n, k - i + 1) : null;
    },
  ];
}

/** The rules in order of precedence at one position: the more specific first. */
const RULES: readonly Rule[] = [
  // 15 марта 2027, 15 March 2027
  (t, i) => {
    const day = smallNumber(t[i], 31);
    const month = monthOf(t[i + 1]);
    const year = yearOf(t[i + 2]);
    const date = day && month && year ? dayOf(year, month, day) : null;
    return date ? { date, kind: 'day', length: 3 } : null;
  },
  // March 15, 2027; March 15th 2027
  (t, i) => {
    const month = monthOf(t[i]);
    const day = smallNumber(t[i + 1], 31);
    if (!month || !day) return null;
    const k = is(t[i + 2], ORDINAL_SUFFIX) ? i + 3 : i + 2;
    const year = yearOf(t[k]);
    const date = year ? dayOf(year, month, day) : null;
    return date ? { date, kind: 'day', length: k - i + 1 } : null;
  },
  // 2027 жылғы 15 наурыз
  (t, i) => {
    const year = yearOf(t[i]);
    if (year === null) return null;
    const k = is(t[i + 1], YEAR_WORD) ? i + 2 : i + 1;
    const day = smallNumber(t[k], 31);
    const month = monthOf(t[k + 1]);
    const date = day && month ? dayOf(year, month, day) : null;
    return date ? { date, kind: 'day', length: k - i + 2 } : null;
  },
  ...periodRules('quarter', QUARTER_LETTER, QUARTER_WORD, 4),
  ...periodRules('half', HALF_LETTER, HALF_WORD, 2),
  // марта 2027, March 2027, наурыз 2027 (года)
  (t, i) => {
    const month = monthOf(t[i]);
    const year = yearOf(t[i + 1]);
    const date = month && year ? endOfMonth(year, month) : null;
    if (!date) return null;
    return { date, kind: 'month', length: is(t[i + 2], YEAR_WORD) ? 3 : 2 };
  },
  // 2027 жылдың наурызына, 2027 наурыз
  (t, i) => {
    const year = yearOf(t[i]);
    if (year === null) return null;
    const k = is(t[i + 1], YEAR_WORD) ? i + 2 : i + 1;
    const month = monthOf(t[k]);
    const date = month ? endOfMonth(year, month) : null;
    return date ? { date, kind: 'month', length: k - i + 1 } : null;
  },
  // до 2027 года, к 2027 году, by 2027, до конца 2028 года, by the end of 2028
  (t, i) => {
    if (!is(t[i], YEAR_CONTEXT)) return null;
    let k = i + 1;
    if (is(t[k], THE_WORD) && is(t[k + 1], END_WORD)) k += 1;
    if (is(t[k], END_WORD)) {
      k += 1;
      if (is(t[k], OF_WORD)) k += 1;
    }
    const year = yearOf(t[k]);
    if (year === null || quantityAfter(t[k + 1])) return null;
    return { date: `${year}-12-31`, kind: 'year', length: k - i + (is(t[k + 1], YEAR_WORD) ? 2 : 1) };
  },
  // 2028 жылға дейін, 2028 жылға қарай, 2028 жылдың соңына дейін: a deadline word after the year
  (t, i) => {
    const year = yearOf(t[i]);
    if (year === null || !is(t[i + 1], YEAR_WORD)) return null;
    const k = is(t[i + 2], END_WORD) ? i + 3 : i + 2;
    if (!is(t[k], DEADLINE_AFTER)) return null;
    return { date: `${year}-12-31`, kind: 'year', length: k - i };
  },
];

/** A unit, currency or scale word: the number before it counts something, it is not a year. */
function quantityAfter(token: Token | undefined): boolean {
  if (token?.kind === 'sign') return true;
  if (token?.kind !== 'word') return false;
  return (
    UNIT_WORD.test(token.norm) ||
    CURRENCY_WORDS.some((c) => c.pattern.test(token.norm)) ||
    SCALE_WORDS.some((w) => w.pattern.test(token.norm))
  );
}

/** Numeric dates: ISO (2027-03-15) and day first (15.03.2027, 15/03/2027). */
const NUMERIC_DATES: readonly { pattern: RegExp; order: 'ymd' | 'dmy' }[] = [
  { pattern: /(?<![\d.])(\d{4})-(\d{2})-(\d{2})(?![\d])/g, order: 'ymd' },
  { pattern: /(?<![\d.])(\d{1,2})[./](\d{1,2})[./](\d{4})(?![\d.])/g, order: 'dmy' },
];

export interface DateOptions {
  /**
   * Today as YYYY-MM-DD: a date or period that ended before it is not a deadline and is dropped ("до
   * марта 2020"). Unset: nothing is dropped (the functions stay pure; the intake module passes the
   * transaction's date).
   */
  today?: string;
}

/** Every date or period in the text, in order of position; overlapping matches keep the first. */
export function findDates(text: string, options: DateOptions = {}): DateMatch[] {
  const found: DateMatch[] = [];
  for (const { pattern, order } of NUMERIC_DATES) {
    for (const m of text.matchAll(pattern)) {
      const [a, b, c] = [Number(m[1]), Number(m[2]), Number(m[3])];
      const date = order === 'ymd' ? dayOf(a, b, c) : dayOf(c, b, a);
      if (date) found.push({ date, kind: 'day', start: m.index, end: m.index + m[0].length });
    }
  }
  const tokens = tokenize(text).filter((tok) => !found.some((f) => tok.start < f.end && tok.end > f.start));
  for (let i = 0; i < tokens.length; i++) {
    for (const rule of RULES) {
      const hit = rule(tokens, i);
      if (!hit || !close(text, tokens, i, hit.length)) continue;
      let first = i;
      let last = i + hit.length - 1;
      if (is(tokens[first - 1], DEADLINE_BEFORE) && close(text, tokens, first - 1, 2)) first -= 1;
      if (is(tokens[last + 1], DEADLINE_AFTER) && close(text, tokens, last, 2)) last += 1;
      found.push({
        date: hit.date,
        kind: hit.kind,
        start: (tokens[first] as Token).start,
        end: (tokens[last] as Token).end,
      });
      i += hit.length - 1;
      break;
    }
  }
  found.sort((x, y) => x.start - y.start || y.end - x.end);
  const kept = found.filter((f, k) => !found.slice(0, k).some((g) => f.start < g.end && f.end > g.start));
  const today = options.today;
  return today === undefined ? kept : kept.filter((f) => f.date >= today);
}

/** The first date or period that has not ended before `options.today`, or null. */
export function prefillDate(text: string, options: DateOptions = {}): DateMatch | null {
  return findDates(text, options)[0] ?? null;
}
