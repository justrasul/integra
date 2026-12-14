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

export { chooseLanguage, detectableLanguages, detectLanguage, type LanguageProposal } from './detect';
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
