// Content module (ADR 0009; docs/plans/stage-1.md §D.1): the free text of cards, decisions and replies,
// one original per owner and field, and the second mint of TextSegment (§D.2). Starts in slice 1.3 with
// originals only; language detection (detect.ts) is part of the slice, translation (translate.ts) and
// the reader view (view.ts) arrive with slices 1.4 and 1.14.
//
// Exported API (slice 1.3):
//   writeOriginal(tx, { ownerType, ownerId, field, locale, text }) -> ContentText
//   writeCardOriginals(tx, { cardVersionId, locale, texts }) -> ContentText[]
//   writeDsrResponse(tx, { requestId, text, locale }) -> content text ID (a DsrResponseWriter)
//   readOriginals(db, { ownerType, ownerId }), readOriginalsOf(db, { ownerType, ownerIds, fields }),
//   readContentText(db, id)
//   toTextSegment(text): the second mint, for a model task (originals of card, decision, segment)
//   assertStorableText(text, field)
//   detectLanguage(text, offered) -> { language, letters }: a proposal over the offered content locales
//   chooseLanguage(proposal, authorChoice) -> { language, languageSource }: the author's choice wins
//   replyLanguage(text, interfaceLocale) -> the language stored with an office reply (never a pseudo-locale)
//   isStorableLocale(tag): a tag stored text may carry (well-formed, no private-use region)
// Slice 1.4:
//   writeOriginal also stores decision comments (owner decision, field comment) and conflict notes
//   (owner conflict_note, field body), written before the decision or declaration that names them
//   writeHumanCanonical(tx, { cardVersionId, field, text }) -> ContentText: a person's canonical English
//   title or summary (engine human); readHumanCanonical(tx, cardVersionId) -> the current ones by field
//   hasWords(text): at least one letter or digit, the rule of a comment or note (review fix; the database
//   refuses others with CHECK content_texts_words)

export {
  CANONICAL_FIELDS,
  CANONICAL_LOCALE,
  type CanonicalField,
  readHumanCanonical,
  writeHumanCanonical,
} from './canonical';
export {
  chooseLanguage,
  detectableLanguages,
  detectLanguage,
  type LanguageProposal,
  replyLanguage,
} from './detect';
export { isStorableLocale } from './locale';
export {
  assertStorableText,
  CARD_CONTENT_FIELDS,
  type CardContentFieldCode,
  type ContentText,
  type OriginalOwnerType,
  readContentText,
  readDsrResponses,
  readOriginals,
  readOriginalsOf,
  toTextSegment,
  writeCardOriginals,
  writeDsrResponse,
  writeOriginal,
} from './texts';
export { hasWords } from './words';
