// Dictionary matches in the author's text (docs/plans/stage-1.md slice 1.3 "Rule prefill"): a company or
// a business line whose name (any locale of `name_i18n`) or keyword appears in the text. Pure: the
// caller passes the entries it may read. Matching is by whole words, case-insensitive, with ё read as
// е and quotes ignored; the last letters of a name word may change with the case ending ("Альфа-Руда",
// "Альфа-Руды", "Альфа-Рудаға"). A name counts more than a keyword. Two entries of the same kind with the
// same best score are a tie: nothing is proposed and the author chooses.

export type DictionaryEntryKind = 'company' | 'business_line';

export interface DictionaryMatchEntry {
  kind: DictionaryEntryKind;
  id: string;
  /** Names per locale, as the protocol office keeps them (name_i18n). */
  names: Readonly<Record<string, string>>;
  /** Keywords per locale (business lines, from slice 1.4). */
  keywords?: Readonly<Record<string, readonly string[]>>;
}

export interface DictionaryMatch {
  kind: DictionaryEntryKind;
  id: string;
  /** `name` when a name matched, else `keyword`. */
  via: 'name' | 'keyword';
  /** The locale of the name or keyword that matched. */
  locale: string;
  start: number;
  end: number;
}

interface Word {
  norm: string;
  start: number;
  end: number;
}

const NAME_SCORE = 2;
const KEYWORD_SCORE = 1;
/** Letters a case ending may replace at the end of a name word, and how many it may add. */
const SOFT_ENDING = /[аеёиоуыэюяйьaeiouy]{1,2}$/u;
const MAX_ENDING = 4;
const MIN_STEM = 3;

/** Lower case, with the diaeresis dropped (ё reads as е) and the result composed again. */
function normalise(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\u0308/gu, '')
    .normalize('NFC')
    .toLowerCase();
}

/** Words of a text with their offsets; hyphens, quotes and punctuation separate words. */
export function words(text: string): Word[] {
  const out: Word[] = [];
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
    out.push({ norm: normalise(m[0]), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/** A text word is the name word, or the name word with another case ending. */
function sameWord(nameWord: string, textWord: string): boolean {
  if (nameWord === textWord) return true;
  const stem = nameWord.replace(SOFT_ENDING, '');
  if (stem.length < MIN_STEM || /\p{N}/u.test(nameWord)) return false;
  return textWord.startsWith(stem) && textWord.length - stem.length <= MAX_ENDING;
}

/** Positions where all the words of a phrase appear in a row. */
function occurrences(phrase: string, text: readonly Word[]): { start: number; end: number }[] {
  const parts = words(phrase).map((w) => w.norm);
  if (parts.length === 0) return [];
  const hits: { start: number; end: number }[] = [];
  for (let i = 0; i + parts.length <= text.length; i++) {
    if (parts.every((p, k) => sameWord(p, (text[i + k] as Word).norm))) {
      hits.push({ start: (text[i] as Word).start, end: (text[i + parts.length - 1] as Word).end });
    }
  }
  return hits;
}

/** The best match of each kind; a kind with a tie at the top has none. */
export function matchDictionary(
  text: string,
  entries: readonly DictionaryMatchEntry[],
): Partial<Record<DictionaryEntryKind, DictionaryMatch>> {
  const textWords = words(text);
  const scored: { match: DictionaryMatch; score: number }[] = [];
  for (const entry of entries) {
    let best: { match: DictionaryMatch; score: number } | null = null;
    const consider = (via: 'name' | 'keyword', locale: string, phrase: string) => {
      const score = via === 'name' ? NAME_SCORE : KEYWORD_SCORE;
      const first = occurrences(phrase, textWords)[0];
      if (!first) return;
      if (!best || score > best.score || (score === best.score && first.start < best.match.start)) {
        best = { match: { kind: entry.kind, id: entry.id, via, locale, ...first }, score };
      }
    };
    for (const [locale, name] of Object.entries(entry.names)) consider('name', locale, name);
    for (const [locale, list] of Object.entries(entry.keywords ?? {})) {
      for (const keyword of list) consider('keyword', locale, keyword);
    }
    if (best) scored.push(best);
  }
  const result: Partial<Record<DictionaryEntryKind, DictionaryMatch>> = {};
  for (const kind of ['company', 'business_line'] as const) {
    const ofKind = scored.filter((s) => s.match.kind === kind);
    const top = Math.max(0, ...ofKind.map((s) => s.score));
    const leaders = ofKind.filter((s) => s.score === top);
    if (leaders.length === 1) result[kind] = (leaders[0] as { match: DictionaryMatch }).match;
  }
  return result;
}
