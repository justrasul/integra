// Intake module (docs/plans/stage-1.md slice 1.3, §B.1, §D.1): the author's submission before it becomes
// a topic. Typed text only in this slice (voice and files arrive with slices 1.8 to 1.12); no model is
// called anywhere, so every topic ends "Not AI-assessed". Every step authorises, runs in the author's
// transaction (withActor) and writes its audit entry on the submission company's chain, role author, in
// that transaction. The author's text is data, never instructions; it never enters a log line or an audit
// body. Functions return codes, IDs and ordinals; the interface renders them from the catalogs.
//
// Exported API (slice 1.3):
//   getIntakeOptions(db, actor) -> IntakeOptions: companies (dictionary names), offered levels, content
//     locales per author company
//   createSubmission(db, actor, { companyId, confidentiality?, inputLocale }) -> CreatedSubmission
//     audit submission.created
//   submitTypedText(db, actor, { submissionId, text }) -> SubmittedText
//     audit submission.text_added, card.drafted, clarification.asked, submission.ready_for_confirmation
//   answerQuestion(db, actor, { submissionId, questionId, text }) -> AnsweredQuestion
//     audit clarification.answered, card.drafted (when the answer fills a field),
//     submission.ready_for_confirmation (when the last question is answered)
//   markReadyForConfirmation(db, actor, { submissionId }): skip the remaining questions
//   editCard(db, actor, { submissionId, expectedRevision, fields, language? }) -> EditedCard; audit card.edited
//   confirmSubmission(db, actor, { submissionId, expectedRevision, jobs }) -> RegisteredTopic
//     audit topic.registered (pipeline), then the scoring job records topic.assessed
//   getOwnSubmission(db, actor, submissionId) -> OwnSubmission; listOwnOpenSubmissions(db, actor)
//   getTopicSources(db, actor, topicId) -> TopicSources: the segment viewer, read event
//     topic.sources_viewed
//   pure: splitTypedText, chooseQuestions, answerPatch, CLARIFY_RULES, checkLevel, offeredLevels, and the
//     rule prefill (prefill/)
//
// Error codes (DomainError, catalog namespace errors): errors.intake.level_c3, level_not_accepted,
// level_above_own, level_fixed, wrong_state, language_not_offered, question_limit, already_answered;
// errors.not_found, errors.forbidden, errors.auth.two_factor_required, errors.validation,
// errors.conflict.stale_revision, errors.field.{required,too_long,invalid_format},
// errors.consent.{personal_data_required,reacceptance_incomplete}, errors.dictionary.reference_inactive.

export { type EditCardInput, type EditedCard, editCard } from './card';
export {
  type AnsweredQuestion,
  type AnswerQuestionInput,
  answerPatch,
  answerQuestion,
  CLARIFY_RULES,
  chooseQuestions,
  markReadyForConfirmation,
} from './clarify';
export { type ConfirmSubmissionInput, confirmSubmission } from './confirm';
export { checkLevel, type IntakeSettings, offeredLevels, type SubmissionLevel } from './levels';
export * as prefill from './prefill';
export { getTopicSources, type SourceSegmentView, type TopicSources } from './segment-viewer';
export { MAX_TYPED_SEGMENTS, splitTypedText, type TypedParagraph } from './segments';
export type { IntakeCompany } from './shared';
export {
  type CreatedSubmission,
  type CreateSubmissionInput,
  createSubmission,
  getIntakeOptions,
  getOwnSubmission,
  type IntakeOptions,
  listOwnOpenSubmissions,
  type OwnSubmission,
  type SubmitTextInput,
  type SubmittedText,
  submitTypedText,
} from './submissions';
