// A small tokenizer shared by the rule prefill (docs/plans/stage-1.md slice 1.3 "Rule prefill"). It
// splits the author's text into numbers, words and currency signs with their offsets, so each prefill
// rule can match a short sequence of tokens. The text is data: nothing here interprets it beyond
// matching the tables of the prefill files.

export type TokenKind = 'number' | 'word' | 'sign';

export interface Token {
  kind: TokenKind;
  /** The token as written. */
  raw: string;
  /** Lower case for words; numbers and signs as written. A dot after a word ("млн.") is not part of it. */
  norm: string;
  start: number;
  end: number;
  /** A number written right after a letter or a digit (`Q1`, `A320`): never an amount on its own. */
  attached: boolean;
}

// Numbers: thousands grouped by spaces (also no-break and thin spaces), by commas or by dots, each with
// an optional fraction, or plain digits with an optional fraction. The first alternative that fits wins,
// so "1,500" is fifteen hundred and "1,5" is one and a half. A group is exactly three digits, so "1 2027"
// stays two numbers, and a number that starts with 0 is never grouped ("0.555" is a fraction).
const NUMBER =
  /[1-9]\d{0,2}(?:[ \u00A0\u202F\u2009]\d{3})+(?!\d)(?:[.,]\d+)?|[1-9]\d{0,2}(?:,\d{3})+(?!\d)(?:\.\d+)?|[1-9]\d{0,2}(?:\.\d{3})+(?!\d)(?:,\d+)?|\d+(?:[.,]\d+)?/y;
const WORD = /[\p{L}\p{M}]+/uy;
const SIGN = /[$€₽₸]/y;

/** Splits a text into tokens; anything else (punctuation, spaces) only separates them. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i] as string;
    const before = i > 0 ? (text[i - 1] as string) : '';
    let m: RegExpExecArray | null = null;
    let kind: TokenKind | null = null;
    if (/\d/.test(ch)) {
      NUMBER.lastIndex = i;
      m = NUMBER.exec(text);
      kind = 'number';
    } else if (/[\p{L}\p{M}]/u.test(ch)) {
      WORD.lastIndex = i;
      m = WORD.exec(text);
      kind = 'word';
    } else if (/[$€₽₸]/.test(ch)) {
      SIGN.lastIndex = i;
      m = SIGN.exec(text);
      kind = 'sign';
    }
    if (m && kind) {
      const raw = m[0];
      const norm = kind === 'word' ? raw.toLowerCase() : raw;
      tokens.push({
        kind,
        raw,
        norm,
        start: i,
        end: i + raw.length,
        attached: kind === 'number' && /[\p{L}\p{M}\d]/u.test(before),
      });
      i += raw.length;
    } else {
      i += 1;
    }
  }
  return tokens;
}

/** The text between two tokens is only spacing and light punctuation, at most `max` characters. */
export function adjacent(text: string, left: Token, right: Token, max = 3): boolean {
  const gap = text.slice(left.end, right.start);
  return gap.length <= max && /^[\s\u00A0\u202F\u2009,–-]*$/.test(gap);
}
