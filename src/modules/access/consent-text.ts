import { createHash } from 'node:crypto';
import { canonicalize } from '@/modules/audit';
import { listLocales, loadMessages } from '@/modules/i18n';

// The wording a person accepts when joining, tied to the version stored with every consent row
// (tema.consents.text_version = ACCESS_DEFAULTS.consentTextVersion). Each version's texts are kept in
// consent-versions/<version>.json with their SHA-256, so the operator can show which text a person
// accepted (research 03: "text version hash"). tests/access-consent-text.test.ts fails when a text
// below changes in a catalog without a new version; `pnpm consent:archive` writes the archive entry.

/** Message keys (namespace auth) shown in the consent part of the join form, in screen order. */
export const CONSENT_TEXT_KEYS = [
  'join.consentTitle',
  'consent.legalDraft',
  'consent.personalData',
  'consent.aiTitle',
  'consent.aiNotice',
  'consent.withAi',
  'consent.noAi',
  'consent.noAiNote',
] as const;

/** Locale tag to message key to text. */
export type ConsentTexts = Record<string, Record<string, string>>;

export interface ConsentTextVersion {
  version: string;
  /** SHA-256 (hex) of the RFC 8785 canonical JSON of `texts`. */
  sha256: string;
  texts: ConsentTexts;
}

function lookup(messages: unknown, key: string): string | undefined {
  let node: unknown = messages;
  for (const part of key.split('.')) {
    if (typeof node !== 'object' || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/**
 * The consent texts of every locale a person can join in (pseudo-locales are layout tests, not
 * wording). `auth` reads a locale's auth namespace; by default from the catalogs.
 */
export function consentTexts(
  auth: (locale: string) => unknown = (locale) => loadMessages(locale, ['auth']).auth,
): ConsentTexts {
  const texts: ConsentTexts = {};
  for (const { tag, status } of listLocales()) {
    if (status === 'pseudo') continue;
    const messages = auth(tag);
    const own: Record<string, string> = {};
    for (const key of CONSENT_TEXT_KEYS) {
      const text = lookup(messages, key);
      if (text !== undefined) own[key] = text;
    }
    texts[tag] = own;
  }
  return texts;
}

export function consentTextHash(texts: ConsentTexts): string {
  return createHash('sha256').update(canonicalize(texts)).digest('hex');
}

export function consentTextVersion(
  version: string,
  texts: ConsentTexts = consentTexts(),
): ConsentTextVersion {
  return { version, sha256: consentTextHash(texts), texts };
}
