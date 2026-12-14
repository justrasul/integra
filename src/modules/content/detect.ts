import { z } from 'zod';
import type { LanguageSource } from '@/platform/schema';
import vocabularyFile from './detect-vocabulary.json';
import { isStorableLocale } from './locale';

// The language of an original (docs/plans/stage-1.md slice 1.3 "Language of the original", §I): a
// script and stop-word heuristic over the content locales the holding offers (settings
// languages.contentLocales). It only proposes: Kazakh and Kyrgyz, and Russian text with Kazakh names,
// are known confusions (i18n-workflow skill), so the card review shows the proposal as a chip the author
// can change. The author's choice wins and is stored with language_source `author`; a proposal left
// untouched is stored as `detected` (chooseLanguage). No external call; the text is data.
//
// How: the text is cut into sentences. Each sentence is Latin or Cyrillic by the majority of its
// letters; among the offered languages of that script, the one with the most function words
// (detect-vocabulary.json) wins, each letter only that language uses counting half a word. A mixed text
// gets the language with the largest part: the most letters over its sentences.

const vocabularySchema = z.object({
  languages: z.record(
    z.string().regex(/^[a-z]{2,3}$/),
    z.strictObject({
      script: z.enum(['latin', 'cyrillic']),
      letters: z.string(),
      stopWords: z.array(z.string().min(1)).min(1),
    }),
  ),
});

type Script = 'latin' | 'cyrillic';

interface LanguageRule {
  script: Script;
  letters: ReadonlySet<string>;
  stopWords: ReadonlySet<string>;
}

const RULES: ReadonlyMap<string, LanguageRule> = new Map(
  Object.entries(vocabularySchema.parse(vocabularyFile).languages).map(([code, v]) => [
    code,
    { script: v.script, letters: new Set([...v.letters]), stopWords: new Set(v.stopWords) },
  ]),
);

/** Weight of one language-specific letter against one function word. */
const LETTER_WEIGHT = 0.5;

export interface LanguageProposal {
  /** An offered locale tag, or null when nothing fits (no letters, no offered language of the script). */
  language: string | null;
  /** Letters per offered locale tag over the sentences given to it. */
  letters: Record<string, number>;
}

/** The languages detection knows: the primary subtags of detect-vocabulary.json. */
export function detectableLanguages(): string[] {
  return [...RULES.keys()];
}

function primary(tag: string): string {
  return tag.toLowerCase().split('-')[0] as string;
}

function scriptOf(sentence: string): { script: Script | null; letters: number } {
  const latin = sentence.match(/\p{Script=Latin}/gu)?.length ?? 0;
  const cyrillic = sentence.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  if (latin === 0 && cyrillic === 0) return { script: null, letters: 0 };
  return { script: cyrillic >= latin ? 'cyrillic' : 'latin', letters: latin + cyrillic };
}

function score(rule: LanguageRule, words: readonly string[], chars: readonly string[]): number {
  const hits = words.filter((w) => rule.stopWords.has(w)).length;
  const specific = chars.filter((c) => rule.letters.has(c)).length;
  return hits + specific * LETTER_WEIGHT;
}

/** The language of one sentence among the offered tags, or null. */
function sentenceLanguage(sentence: string, offered: readonly string[], script: Script): string | null {
  const candidates = offered.filter((tag) => RULES.get(primary(tag))?.script === script);
  if (candidates.length <= 1) return candidates[0] ?? null;
  const lower = sentence.toLowerCase();
  const words = lower.match(/[\p{L}\p{M}]+/gu) ?? [];
  const chars = [...lower];
  let best: { tag: string; score: number; specific: number } | null = null;
  for (const tag of candidates) {
    const rule = RULES.get(primary(tag)) as LanguageRule;
    const s = score(rule, words, chars);
    // A tie goes to the language with fewer letters of its own: a Cyrillic sentence with no Kazakh
    // letter and no function word is more likely Russian.
    if (!best || s > best.score || (s === best.score && rule.letters.size < best.specific)) {
      best = { tag, score: s, specific: rule.letters.size };
    }
  }
  return best?.tag ?? null;
}

/** Proposes the language of a text among the offered content locales (see the file comment). */
export function detectLanguage(text: string, offered: readonly string[]): LanguageProposal {
  const known = [...new Set(offered)].filter((tag) => RULES.has(primary(tag)));
  const letters: Record<string, number> = {};
  for (const sentence of text.match(/[^.!?…\n]+[.!?…]*/gu) ?? []) {
    const { script, letters: count } = scriptOf(sentence);
    if (script === null) continue;
    const tag = sentenceLanguage(sentence, known, script);
    if (tag !== null) letters[tag] = (letters[tag] ?? 0) + count;
  }
  const ranked = Object.entries(letters).sort((a, b) => b[1] - a[1]);
  const [top, second] = ranked;
  const language = top && (!second || second[1] < top[1]) ? top[0] : null;
  return { language, letters };
}

/**
 * The language stored with an original: the author's choice when they made one that differs from the
 * proposal (`author`), else the proposal (`detected`). Null when there is neither.
 */
export function chooseLanguage(
  proposal: string | null,
  authorChoice?: string | null,
): { language: string; languageSource: LanguageSource } | null {
  if (authorChoice && authorChoice !== proposal) return { language: authorChoice, languageSource: 'author' };
  if (proposal) return { language: proposal, languageSource: 'detected' };
  return null;
}

/**
 * The language stored with a reply of the protocol office (slice 1.3 review: it was the interface
 * locale, which may be a pseudo-locale): the language detected among those detection knows; else
 * `interfaceLocale` when stored text may carry it (no private-use region, so never en-XA or ar-XB);
 * else `und`, the BCP 47 tag for an undetermined language.
 */
export function replyLanguage(text: string, interfaceLocale: string): string {
  const detected = detectLanguage(text, detectableLanguages()).language;
  if (detected) return detected;
  return isStorableLocale(interfaceLocale) ? interfaceLocale : 'und';
}
