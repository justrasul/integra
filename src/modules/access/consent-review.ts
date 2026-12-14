import { DEFAULT_LOCALE, listLocales } from '@/modules/i18n';
import {
  type ConsentReviewState,
  type ConsentTextVersion,
  parseConsentTextVersion,
  reviewStateOf,
} from './consent-text';
import current from './consent-versions/draft-2026-12-14.3.json';
import { ACCESS_DEFAULTS } from './settings';

// The review state of the consent wording in force (ACCESS_DEFAULTS.consentTextVersion), read from its
// archive file. Production start-up refuses on it (src/startup-facts.ts, §D.2 of the Stage 1 plan); every
// other deployment shows it as banners: "Draft wording — awaiting legal review" while placeholders remain
// or the lawyers have not approved the English wording, and "Draft translation — awaiting human review" in
// a non-source locale whose legal texts are not human-reviewed. When the version changes, import its file
// here; tests/access-consent-text.test.ts fails while the two disagree.

let parsed: ConsentTextVersion | undefined;

/** The archived entry of the version in force; throws when the import names another version. */
export function currentConsentText(): ConsentTextVersion {
  parsed ??= parseConsentTextVersion(current);
  if (parsed.version !== ACCESS_DEFAULTS.consentTextVersion) {
    throw new Error(
      `consent-review.ts imports ${parsed.version}, but the version in force is ${ACCESS_DEFAULTS.consentTextVersion}`,
    );
  }
  return parsed;
}

/** Locales a person can read the consent in: every registered locale except the pseudo-locales. */
function offeredLocales(): string[] {
  return listLocales()
    .filter((l) => l.status !== 'pseudo')
    .map((l) => l.tag);
}

export function consentReviewState(): ConsentReviewState {
  return reviewStateOf(currentConsentText(), offeredLocales());
}

export type ConsentDraftNotice = 'consent.draftWording' | 'consent.draftTranslation';

/**
 * Message keys (namespace auth) of the banners to show under the consent text and the AI notice in
 * `locale`. Empty only when the wording is approved, holds no placeholder and the locale is reviewed.
 * A pseudo-locale or an unregistered locale is never reviewed.
 */
export function consentDraftNotices(locale: string): ConsentDraftNotice[] {
  const state = consentReviewState();
  const notices: ConsentDraftNotice[] = [];
  if (!state.wordingApproved || state.placeholders.length > 0) notices.push('consent.draftWording');
  const offered = offeredLocales();
  if (locale !== DEFAULT_LOCALE && (!offered.includes(locale) || state.unreviewedLocales.includes(locale))) {
    notices.push('consent.draftTranslation');
  }
  return notices;
}
