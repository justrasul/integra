// Bidirectional-text isolation (research 06 §4, W3C "Inline markup and bidirectional text").
// ICU MessageFormat 1 does not isolate placeholders, so a Hebrew or Arabic name inside a Russian
// sentence can reorder the words around it. In React render user content inside <bdi>; in plain
// text (messenger, push, e-mail subject, CSV) wrap it with these isolates.

export const FSI = '\u2068'; // FIRST STRONG ISOLATE: direction taken from the text itself
export const LRI = '\u2066'; // LEFT-TO-RIGHT ISOLATE: amounts, IDs, phone numbers, codes
export const RLI = '\u2067'; // RIGHT-TO-LEFT ISOLATE
export const PDI = '\u2069'; // POP DIRECTIONAL ISOLATE

const ISOLATES = /[\u2066-\u2069]/g;

/** Wraps user content whose direction is unknown (names, titles, comments, file names). */
export function isolate(text: string): string {
  return `${FSI}${text}${PDI}`;
}

/** Wraps text that is always left-to-right (amounts, codes, phone numbers) so it never reorders. */
export function isolateLtr(text: string): string {
  return `${LRI}${text}${PDI}`;
}

/** Removes isolate controls, for comparisons and for channels that reject them. */
export function stripIsolates(text: string): string {
  return text.replace(ISOLATES, '');
}
