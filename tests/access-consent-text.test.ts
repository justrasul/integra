import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CONSENT_TEXT_KEYS,
  type ConsentTextVersion,
  consentTextHash,
  consentTexts,
} from '../src/modules/access/consent-text';
import { ACCESS_DEFAULTS } from '../src/modules/access/settings';

// The consent text version stored with every consent row must name the wording the person saw
// (review finding invariants-5): the archive keeps each version's texts and hash, and the current
// catalogs must match the archived texts of the current version.

const dir = path.resolve(import.meta.dirname, '../src/modules/access/consent-versions');
const archive: ConsentTextVersion[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ file: f, ...(JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as ConsentTextVersion) }))
  .map(({ file, ...entry }) => {
    expect(file, 'file name is the version').toBe(`${entry.version}.json`);
    return entry;
  });

describe('consent text versions', () => {
  it('archives the wording of the current version exactly as the catalogs say it', () => {
    const current = archive.find((v) => v.version === ACCESS_DEFAULTS.consentTextVersion);
    expect(current, `pnpm consent:archive for ${ACCESS_DEFAULTS.consentTextVersion}`).toBeDefined();
    expect(
      consentTexts(),
      'a consent text changed: set a new ACCESS_DEFAULTS.consentTextVersion and run pnpm consent:archive',
    ).toEqual(current?.texts);
    expect(consentTextHash(consentTexts())).toBe(current?.sha256);
  });

  it('covers every consent text in English, Russian and Kazakh', () => {
    const texts = consentTexts();
    for (const locale of ['en', 'ru', 'kk']) {
      expect(Object.keys(texts[locale] ?? {}), locale).toEqual([...CONSENT_TEXT_KEYS]);
    }
  });

  it('never rewrites an archived version: each hash still matches its texts', () => {
    for (const entry of archive) expect(consentTextHash(entry.texts), entry.version).toBe(entry.sha256);
    expect(new Set(archive.map((v) => v.sha256)).size).toBe(archive.length);
    // Consents were recorded with the first draft; its wording stays provable.
    expect(archive.map((v) => v.version)).toContain('draft-2026-12-12');
  });

  it('changes the hash when any one text changes', () => {
    const texts = consentTexts();
    const changed = structuredClone(texts);
    (changed.ru as Record<string, string>)['consent.noAi'] = 'Рассмотреть без ИИ';
    expect(consentTextHash(changed)).not.toBe(consentTextHash(texts));
  });
});
