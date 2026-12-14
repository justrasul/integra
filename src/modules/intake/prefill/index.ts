import type { CardFieldKey, CardFields } from '@/modules/pipeline';
import { prefillAmount } from './amounts';
import { type DateOptions, prefillDate } from './dates';
import { type DictionaryMatchEntry, matchDictionary } from './dictionary-match';

// The rule draft of a card (docs/plans/stage-1.md slice 1.3 "Rule prefill"): pure functions over the
// author's typed segments and the dictionary entries the author may pick from. No model is called. Each
// prefilled field names the segment it came from (field_sources), so the card review can show where a
// value was read. The free-text fields that are prefilled hold the author's own words, unchanged:
// - title: the first sentence of the first segment, cut at a word boundary;
// - summary: the whole typed text;
// - amount_minor and currency: the first amount with a currency (amounts.ts);
// - timeline_date and timeline_text: the first date or period not yet past (dates.ts) and the phrase
//   that named it;
// - proposed_company_id: the company the text names, when exactly one fits best (dictionary-match.ts).
// The ask, the counterparty and what the author brings are left for the author and the questions.

export { type AmountMatch, findAmounts, minorDigits, prefillAmount } from './amounts';
export { type DateKind, type DateMatch, type DateOptions, findDates, prefillDate } from './dates';
export {
  type DictionaryEntryKind,
  type DictionaryMatch,
  type DictionaryMatchEntry,
  matchDictionary,
} from './dictionary-match';

/** Longest prefilled title, in characters: the first sentence is cut at a word boundary before it. */
export const TITLE_MAX_CHARS = 120;

export interface PrefillSegment {
  id: string;
  text: string;
}

export interface CardPrefill {
  fields: CardFields;
  /** Field → the IDs of the segments its value came from. */
  fieldSources: Partial<Record<CardFieldKey, string[]>>;
}

/** The first sentence of a text, at most TITLE_MAX_CHARS, cut at a word boundary; null when blank. */
export function firstSentence(text: string): string | null {
  const trimmed = text.trim().replace(/\s+/gu, ' ');
  if (trimmed === '') return null;
  const end = trimmed.search(/[.!?…](?:\s|$)/u);
  const sentence = end >= 0 ? trimmed.slice(0, end + 1) : trimmed;
  if (sentence.length <= TITLE_MAX_CHARS) return sentence;
  const cut = sentence.slice(0, TITLE_MAX_CHARS);
  const space = cut.lastIndexOf(' ');
  return (space > 0 ? cut.slice(0, space) : cut).trimEnd();
}

/** The rule draft of a card from the typed segments, in order; `options.today` drops past dates. */
export function prefillCard(
  segments: readonly PrefillSegment[],
  dictionary: readonly DictionaryMatchEntry[] = [],
  options: DateOptions = {},
): CardPrefill {
  const fields: CardFields = {};
  const fieldSources: Partial<Record<CardFieldKey, string[]>> = {};
  const set = <K extends CardFieldKey>(key: K, value: CardFields[K], segmentId: string) => {
    if (fields[key] !== undefined && fields[key] !== null) return;
    fields[key] = value;
    fieldSources[key] = [segmentId];
  };
  const first = segments[0];
  if (first) {
    const title = firstSentence(first.text);
    if (title) set('title', title, first.id);
  }
  const summary = segments
    .map((s) => s.text.trim())
    .filter((t) => t !== '')
    .join('\n\n');
  if (summary !== '') {
    fields.summary = summary;
    fieldSources.summary = segments.filter((s) => s.text.trim() !== '').map((s) => s.id);
  }
  for (const segment of segments) {
    const amount = prefillAmount(segment.text);
    if (amount) {
      set('amount_minor', amount.amountMinor, segment.id);
      set('currency', amount.currency, segment.id);
    }
    const date = prefillDate(segment.text, options);
    if (date) {
      set('timeline_date', date.date, segment.id);
      set('timeline_text', segment.text.slice(date.start, date.end), segment.id);
    }
    const company = matchDictionary(segment.text, dictionary).company;
    if (company) set('proposed_company_id', company.id, segment.id);
  }
  return { fields, fieldSources };
}
