// Whether a free text says something: at least one letter or digit (slice 1.4 review fix; docs/plans/
// stage-1.md slice 1.4 "Review fixes"). A decision comment or a conflict note made only of white space,
// invisible characters (zero-width space U+200B, word joiner U+2060, byte order mark U+FEFF, no-break
// space U+00A0) or punctuation is no comment: a rejection needs a comment the author can read
// (CLAUDE.md product invariants). String.prototype.trim() misses U+200B, U+2060 and U+FEFF is not all.
//
// The same rule as the database's CHECK content_texts_words (migration 20261214231700): the text matches
// [[:alnum:]] under the pg_c_utf8 collation, which is Unicode Alphabetic or an ASCII digit 0-9. Other
// decimal digits (such as Arabic-Indic) do not count on either side, so the two never disagree
// (docs/research/12-stage-1-spikes.md, slice 1.4).

const WORD_CHARACTER = /[\p{Alphabetic}0-9]/u;

export function hasWords(text: string): boolean {
  return WORD_CHARACTER.test(text);
}
