import { isMessageKey } from '@/modules/i18n';

// Codes the intake screens show to the author, as catalog messages (slice 1.3 review): a content
// language the catalog does not name, and a clarifying question whose key the catalog lacks, were shown
// as bare codes.

/** Content languages with their own catalog name (content.language.*). */
const NAMED = ['kk', 'ru', 'en'] as const;
type Named = (typeof NAMED)[number];

export type LanguageMessage =
  | { key: `content.language.${Named}`; values?: undefined }
  | { key: 'content.language.other'; values: { code: string } };

/** The catalog message naming a content language: its own name, or "other language" with its code. */
export function languageMessage(code: string): LanguageMessage {
  return (NAMED as readonly string[]).includes(code)
    ? { key: `content.language.${code as Named}` }
    : { key: 'content.language.other', values: { code } };
}

/** A clarifying question's catalog key, or the generic question when the catalog lacks the key. */
export function questionKey(key: string): string {
  return isMessageKey(key) ? key : 'intake.clarify.generic';
}
