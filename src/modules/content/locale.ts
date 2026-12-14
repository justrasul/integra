// The language tags stored text may carry (content_texts.locale). Pure; used by texts.ts and detect.ts.

const LOCALE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
/**
 * A user-assigned (private-use) region subtag: AA, QM-QZ, XA-XZ, ZZ (BCP 47 via ISO 3166-1). The
 * pseudo-locales en-XA and ar-XB are interface locales for layout testing, never the language of stored
 * text (slice 1.3 review): a reply written while the interface is in one of them gets the detected
 * language instead (replyLanguage).
 */
const PRIVATE_REGION_RE = /-(?:AA|Q[M-Z]|X[A-Z]|ZZ)(?:-|$)/;

/** True for a language tag stored text may carry: well-formed, with no private-use region. */
export function isStorableLocale(tag: string): boolean {
  return LOCALE_RE.test(tag) && !PRIVATE_REGION_RE.test(tag);
}
