import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { consentReviewState, currentConsentText } from '../src/modules/access/consent-review';
import {
  CONSENT_TEXT_CONDITIONS,
  CONSENT_TEXT_KEYS,
  type ConsentTextVersion,
  consentTextHash,
  consentTexts,
  parseConsentTextVersion,
  placeholderKeys,
} from '../src/modules/access/consent-text';
import { ACCESS_DEFAULTS } from '../src/modules/access/settings';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// The consent text version stored with every consent row must name the wording the person saw
// (review finding invariants-5): the archive keeps each version's texts and hash, and the current
// catalogs must match the archived texts of the current version.

const dir = path.resolve(import.meta.dirname, '../src/modules/access/consent-versions');
const archive: ConsentTextVersion[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .map((f) => ({ file: f, ...parseConsentTextVersion(JSON.parse(readFileSync(path.join(dir, f), 'utf8'))) }))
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
    (changed.ru as Record<string, string>)['ai.choice.noAi'] = 'Рассмотреть без ИИ';
    expect(consentTextHash(changed)).not.toBe(consentTextHash(texts));
  });
});

describe('consent text version 3 (slice 1.2)', () => {
  it('marks every placeholder, the conditional cross-border text and a review record per locale', () => {
    const current = currentConsentText();
    expect(current.version).toBe(ACCESS_DEFAULTS.consentTextVersion);
    expect(current.placeholders).toEqual(placeholderKeys(current.texts));
    expect(current.placeholders).toContain('consent.v3.retention');
    expect(current.conditional).toEqual(CONSENT_TEXT_CONDITIONS);
    expect(Object.keys(current.review?.locales ?? {}).sort()).toEqual(['en', 'kk', 'ru']);
    // The texts name voice, retention and withdrawal, and the AI notice says a person decides.
    const en = current.texts.en ?? {};
    expect(en['consent.v3.voice']).toMatch(/voice/i);
    expect(en['consent.v3.retention']).toMatch(/kept/);
    expect(en['consent.v3.withdrawal']).toMatch(/withdraw/);
    expect(en['ai.notice.body']).toMatch(/A person always makes the decision/);
    // Nothing reviewed yet: no locale is human_reviewed and the lawyers have not approved the wording.
    expect(consentReviewState()).toMatchObject({
      wordingApproved: false,
      unreviewedLocales: ['en', 'kk', 'ru'],
    });
  });

  it('keeps the earlier versions readable', () => {
    for (const version of ['draft-2026-12-12', 'draft-2026-12-12.2']) {
      expect(archive.map((v) => v.version)).toContain(version);
    }
  });
});

describe('tema.consent_text_versions equals the archive (DB, runs here)', () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(async () => {
    await t?.close();
  });

  it('has one row per version file with the same hash, and the current version is the build’s', async () => {
    const rows = await t.owner
      .selectFrom('tema.consent_text_versions')
      .select(['version', 'sha256'])
      .orderBy('ordinal')
      .execute();
    expect(rows.map((r) => [r.version, r.sha256]).sort()).toEqual(
      archive.map((v) => [v.version, v.sha256]).sort(),
    );
    const current = await sql<{ v: string }>`select tema.current_consent_text_version() as v`.execute(t.app);
    expect(current.rows[0]?.v).toBe(ACCESS_DEFAULTS.consentTextVersion);
  });
});
