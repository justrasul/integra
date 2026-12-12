import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { flattenMessages, readLocalesDir } from '../src/modules/i18n/tooling/files';
import {
  collectArguments,
  collectChoices,
  describeArguments,
  literalText,
  parseMessage,
} from '../src/modules/i18n/tooling/icu';
import { accentText, mirrorText, PSEUDO_LOCALES, pseudoMessage } from '../src/modules/i18n/tooling/pseudo';

const ROOT = path.resolve(import.meta.dirname, '..');
const disk = readLocalesDir(path.join(ROOT, 'locales'));

function englishMessages(): Map<string, string> {
  const all = new Map<string, string>();
  for (const [ns, file] of disk.locales.get('en')?.namespaces ?? []) {
    for (const [key, text] of flattenMessages(file.data, ns).messages) all.set(key, text);
  }
  return all;
}

const english = englishMessages();
const [enXA, arXB] = PSEUDO_LOCALES;
if (!enXA || !arXB) throw new Error('pseudo-locales are not defined');

describe('pseudo-localisation transformer', () => {
  it('accents letters, doubles vowels and leaves other characters alone', () => {
    expect(accentText('Save draft')).toBe('Šååvéé ďŕååfţ');
    expect(accentText('12:30 — ₸')).toBe('12:30 — ₸');
    expect(mirrorText('Save draft')).toBe('\u200f\u202eSave\u202c\u200f \u200f\u202edraft\u202c\u200f');
  });

  it('turns arrows round in the right-to-left pseudo-locale, as a translator would', () => {
    // U+2192 is not Bidi_Mirrored: left as it is, it would point back at the duration in a deadline row.
    expect(pseudoMessage('{duration} \u2192 {role}', arXB)).toBe(
      '{duration} \u200f\u202e\u2190\u202c\u200f {role}',
    );
    expect(mirrorText('a \u2190 b')).toContain('\u2192');
  });

  it('never touches ICU syntax: arguments, plural keywords, tags and escapes survive', () => {
    expect(pseudoMessage('Hello, {name}!', enXA)).toBe('[Ĥééļļöö, {name}!]');
    expect(pseudoMessage("It''s {n, number} o''clock", enXA)).toBe("[ÎÎţ''š {n, number} öö''çļööçķ]");
    expect(pseudoMessage('Read <terms>terms</terms>', enXA)).toBe('[Ŕééååď <terms>ţééŕmš</terms>]');
    expect(pseudoMessage('{count, plural, one {# item} other {# items}}', enXA)).toBe(
      '[{count,plural,one{# îîţéém} other{# îîţéémš}}]',
    );
  });

  it('keeps the arguments of every English message in both pseudo-locales', () => {
    expect(english.size).toBeGreaterThan(300);
    for (const [key, message] of english) {
      const expected = describeArguments(collectArguments(parseMessage(message)));
      for (const spec of PSEUDO_LOCALES) {
        const pseudo = pseudoMessage(message, spec);
        expect(describeArguments(collectArguments(parseMessage(pseudo))), `${spec.tag} ${key}`).toBe(
          expected,
        );
      }
    }
  });

  it('makes English about 40 % longer and brackets every message', () => {
    let source = 0;
    let pseudo = 0;
    for (const message of english.values()) {
      const result = pseudoMessage(message, enXA);
      expect(result.startsWith('[') && result.endsWith(']'), message).toBe(true);
      source += literalText(parseMessage(message)).length;
      pseudo += literalText(parseMessage(result)).length;
    }
    const growth = pseudo / source;
    expect(growth).toBeGreaterThan(1.3);
    expect(growth).toBeLessThan(1.6);
  });

  it('gives every right-to-left plural all six Arabic categories', () => {
    for (const message of english.values()) {
      for (const choice of collectChoices(parseMessage(pseudoMessage(message, arXB)))) {
        if (choice.kind !== 'plural') continue;
        expect(choice.options).toEqual(
          expect.arrayContaining(['zero', 'one', 'two', 'few', 'many', 'other']),
        );
      }
    }
  });

  it('matches the committed pseudo-locale catalogs', () => {
    for (const spec of PSEUDO_LOCALES) {
      const onDisk = disk.locales.get(spec.tag);
      expect(onDisk, spec.tag).toBeDefined();
      for (const [ns, file] of onDisk?.namespaces ?? []) {
        for (const [key, text] of flattenMessages(file.data, ns).messages) {
          expect(text, `${spec.tag} ${key}`).toBe(pseudoMessage(english.get(key) ?? '', spec));
        }
      }
    }
  });
});
