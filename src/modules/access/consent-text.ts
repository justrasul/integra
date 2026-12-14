import { createHash } from 'node:crypto';
import { z } from 'zod';
import { canonicalize } from '@/modules/audit';
import { listLocales, loadMessages } from '@/modules/i18n';

// The wording a person accepts when joining or re-accepting, tied to the version stored with every
// consent row (tema.consents.text_version = ACCESS_DEFAULTS.consentTextVersion, checked by the trigger
// tema.consents_guard against tema.current_consent_text_version()). Each version's texts are kept in
// consent-versions/<version>.json with their SHA-256, so the operator can show which text a person
// accepted (research 03: "text version hash"). tests/access-consent-text.test.ts fails when a text
// below changes in a catalog without a new version; `pnpm consent:archive` writes the archive entry.
//
// From version 3 (ADR 0010, amendment of slice 1.2) the file also says which texts still hold
// placeholders, which are shown only in one state of the foreign path, and who reviewed what: a review
// record per locale for the consent texts and the AI-notice texts, and the lawyers' review of the
// English wording. The review records are not part of the hash: a review changes no word.

/**
 * Message keys (namespace auth) of the consent and AI-notice wording, in screen order. `consent.*` is
 * the consent text, `ai.*` the AI notice and the AI choice (§D.2 of the Stage 1 plan).
 */
export const CONSENT_TEXT_KEYS = [
  'consent.v3.title',
  'consent.v3.personalData',
  'consent.v3.voice',
  'consent.v3.retention',
  'consent.v3.withdrawal',
  'consent.v3.crossBorder',
  'ai.notice.title',
  'ai.notice.body',
  'ai.notice.rights',
  'ai.choice.withAi',
  'ai.choice.noAi',
  'ai.choice.noAiNote',
] as const;

export type ConsentTextKey = (typeof CONSENT_TEXT_KEYS)[number];

/** The two texts a reviewer signs off separately: the consent text and the AI notice with the choice. */
export type ConsentTextGroup = 'consent' | 'aiNotice';

export function consentTextGroup(key: string): ConsentTextGroup {
  return key.startsWith('ai.') ? 'aiNotice' : 'consent';
}

/**
 * Texts shown in one state of the foreign model path only: the cross-border consent while it is on
 * (never in Stage 1 so far; the screen shows `privacy.nothingAbroad` instead).
 */
export const CONSENT_TEXT_CONDITIONS = {
  'consent.v3.crossBorder': 'foreign_path_on',
} as const satisfies Partial<Record<ConsentTextKey, 'foreign_path_on' | 'foreign_path_off'>>;

/** A placeholder is text in square brackets that the lawyers replace, e.g. "[audio retention period]". */
const PLACEHOLDER = /\[[^\]]+\]/;

/** Locale tag to message key to text. */
export type ConsentTexts = Record<string, Record<string, string>>;

const reviewRecord = z
  .strictObject({
    status: z.enum(['machine_draft', 'human_reviewed']),
    /** The reviewer's role (never a name, CLAUDE.md rule 6), e.g. "native-speaker reviewer". */
    reviewerRole: z.string().min(1).nullable(),
    /** ISO date of the review. */
    date: z.iso.date().nullable(),
  })
  .refine((r) => r.status === 'machine_draft' || (r.reviewerRole !== null && r.date !== null), {
    message: 'a human_reviewed record names the reviewer role and the date',
  });

const legalReview = z
  .strictObject({
    status: z.enum(['pending', 'approved']),
    reviewerRole: z.string().min(1).nullable(),
    date: z.iso.date().nullable(),
  })
  .refine((r) => r.status === 'pending' || (r.reviewerRole !== null && r.date !== null), {
    message: 'an approved legal review names the reviewer role and the date',
  });

export type ReviewRecord = z.infer<typeof reviewRecord>;
export type LegalReview = z.infer<typeof legalReview>;

const consentTextVersionSchema = z.strictObject({
  version: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,62}$/),
  /** SHA-256 (hex) of the RFC 8785 canonical JSON of `texts`. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  texts: z.record(z.string(), z.record(z.string(), z.string())),
  /** Keys whose text still holds a placeholder in square brackets (version 3 on). */
  placeholders: z.array(z.string()).optional(),
  /** Keys shown in one state of the foreign path only (version 3 on). */
  conditional: z.record(z.string(), z.enum(['foreign_path_on', 'foreign_path_off'])).optional(),
  /** Review records (version 3 on); an older file without them reads as unreviewed. */
  review: z
    .strictObject({
      legal: legalReview,
      locales: z.record(z.string(), z.strictObject({ consent: reviewRecord, aiNotice: reviewRecord })),
    })
    .optional(),
});

export type ConsentTextVersion = z.infer<typeof consentTextVersionSchema>;

/** Parses an archived version file; throws on any shape error (fail closed). */
export function parseConsentTextVersion(raw: unknown): ConsentTextVersion {
  return consentTextVersionSchema.parse(raw);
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

/** Keys whose text holds a placeholder in any locale, in CONSENT_TEXT_KEYS order. */
export function placeholderKeys(texts: ConsentTexts): string[] {
  return CONSENT_TEXT_KEYS.filter((key) =>
    Object.values(texts).some((own) => PLACEHOLDER.test(own[key] ?? '')),
  );
}

/**
 * A new archive entry for the current catalogs: the texts, their hash, the placeholders, the
 * conditions, and review records that say nothing was reviewed yet.
 */
export function consentTextVersion(
  version: string,
  texts: ConsentTexts = consentTexts(),
): ConsentTextVersion {
  const unreviewed: ReviewRecord = { status: 'machine_draft', reviewerRole: null, date: null };
  return {
    version,
    sha256: consentTextHash(texts),
    texts,
    placeholders: placeholderKeys(texts),
    conditional: { ...CONSENT_TEXT_CONDITIONS },
    review: {
      legal: { status: 'pending', reviewerRole: null, date: null },
      locales: Object.fromEntries(
        Object.keys(texts).map((tag) => [tag, { consent: { ...unreviewed }, aiNotice: { ...unreviewed } }]),
      ),
    },
  };
}

/** What production needs before it may start, and what the screens show as banners elsewhere. */
export interface ConsentReviewState {
  version: string;
  /** Keys that still hold a placeholder. */
  placeholders: string[];
  /** The lawyers approved the English wording. */
  wordingApproved: boolean;
  /** Locales whose consent or AI-notice texts are not `human_reviewed`. */
  unreviewedLocales: string[];
}

/**
 * The review state of an archived version for the given locales (the offered, non-pseudo locales). A
 * locale without a record, or a file without review records (versions before 3), counts as unreviewed.
 */
export function reviewStateOf(entry: ConsentTextVersion, locales: readonly string[]): ConsentReviewState {
  const records = entry.review?.locales ?? {};
  return {
    version: entry.version,
    placeholders: entry.placeholders ?? placeholderKeys(entry.texts),
    wordingApproved: entry.review?.legal.status === 'approved',
    unreviewedLocales: locales.filter((tag) => {
      const r = records[tag];
      if (r === undefined) return true;
      return r.consent.status !== 'human_reviewed' || r.aiNotice.status !== 'human_reviewed';
    }),
  };
}
