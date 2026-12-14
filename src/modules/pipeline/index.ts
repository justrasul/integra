// Pipeline module (docs/plans/stage-1.md §B.1, §B.2, §B.3; docs/ARCHITECTURE.md): topics, their stage
// transitions and the topic ID. Starts in slice 1.3.
//
// Exported API (slice 1.3):
//   registerTopic(tx, { submissionId, cardDraftId, actor, jobs }) -> RegisteredTopic
//     the author's transaction (withActor), after the submission is marked confirmed; audit
//     topic.registered; enqueues scoring.score { topic_id, revision 1, trigger registration }
//   assessManual(tx, { topicId, expectedRevision, reason }) -> AssessManualResult
//     the system (tema_worker, no actor); audit topic.assessed
//   the state machine: transitionTarget, transitionToState, escalatedAfter, applyTransition and the code
//   lists (the same table as tema.topic_transition_allowed)
//   the topic ID: formatTopicId, parseTopicId, topicYear, TOPIC_ID_RE
//   card fields: cardFieldsSchema, isCardFields, splitCardFields and the field lists (as tema.is_card_fields)
//   the read lane (§F.0.2; each loader writes its read event before it reads content):
//     getOwnTopic(db, actor, topicId) -> OwnTopic             topic.viewed, own_card:own
//     listRoutingQueue(db, actor, { companyId }) -> RoutingQueue   routing.queue_viewed, list:subtree
//     listOwnTopics(db, actor) -> TopicListRow[]              own records, no read event
//     routingQueueCompanies(actor), topicReader(actor, facts)
//     topicReadAccess(tx, actor, topicId), topicOfSubmission(tx, submissionId): for the intake module
//
// Slice 1.4 (the human funnel; every action checks the policy and the topic revision the person saw,
// moves the topic only through the SQL functions of 20261214231100_decisions.sql and writes its audit
// entries in the same transaction):
//   staff reads (read lane, the event first):
//     getStaffTopic(db, actor, topicId) -> StaffTopic           topic.viewed, card:<company|subtree>
//     getTopicAuthorIdentity(db, actor, topicId)                 topic.author_viewed, author_identity:<reach>
//     getConflictParties(db, actor, topicId) -> ConflictParty[]  topic.parties_viewed (written by SQL)
//     listDecisionQueue(db, actor) -> DecisionQueueRow[]        decision.queue_viewed, list:subtree (part B)
//     decisionQueueCompanies(actor); topicIdOfPublicId(db, actor, publicId) (no content, no event)
//     getStaffTopic adds the actor's own declaration (ownDeclaration, conflictDeclared; part B)
//     getOwnTopic now adds the author's result (decisions with reason and comment, never the decider)
//     topicReadAccess and topicReader serve every staff reader of §B.4 (tema.topic_visible_to_actor)
//   actions:
//     declareConflict(db, actor, { topicId, expectedRevision, hasConflict, relation, note? })
//       audit conflict.declared
//     decideTopic(db, actor, { topicId, expectedRevision, kind take|rework|reject, declaration,
//       assessmentSeen, reasonId?, comment? }) -> DecisionResult
//       audit topic.taken | topic.returned | topic.rejected (+ topic.escalation_resolved)
//     escalateTopic(db, actor, { topicId, expectedRevision, declaration, assessmentSeen, comment? })
//       audit topic.escalated (due time from deadlines.escalationResponse and the work calendar)
//     writeTopicCanonical(db, actor, { topicId, expectedRevision, title?, summary? })
//       audit content.canonical_written
//     resubmitTopicIn(tx, actor, { topicId, expectedRevision, draftFields, jobs }): for the intake
//       module's resubmitCard; audit topic.resubmitted, the scoring job
//   for the routing module: readTopicRow, requireTopicRow, staffResource, writeTopicCanonicalIn,
//     readCardVersion (structured fields and free-text originals of a card version)
//   Errors: errors.decision.{declaration_required,conflict_declared,not_open,reason_not_allowed,
//   assessment_changed}, errors.resubmit.not_returned, errors.content.{canonical_not_needed,
//   canonical_exists}, and the slice 1.3 codes.
//
// Slice 1.5 (the Today screen and the registry; the read models are in the analytics module):
//   markMeeting(db, actor, { topicId, expectedRevision, heldOn YYYY-MM-DD }) -> MeetingMarkResult
//     audit topic.meeting_marked; errors.validation, errors.not_found, errors.conflict.stale_revision,
//     ForbiddenError (topic.mark_meeting), errors.meeting.held_on_out_of_range
//   getStaffTopic now adds the topic's meeting marks (meetings: MeetingMarkView[], the role, never the
//     person)
//   for the analytics module (in the actor's transaction; the caller writes the read event):
//     decisionQueueRowsIn(tx, actor, topicIds, { roles? }) -> DecisionQueueRow[]  (the 1.4 queue's rows)
//     listStaffTopicsIn(tx, filter, { limit, offset }) -> { rows, total }       (the registry's query)
//     cardTitlesIn(tx, cardVersionIds) -> Map<cardVersionId, title>

export { type AssessManualInput, type AssessManualResult, assessManual } from './assess-manual';
export {
  type CanonicalTexts,
  type WriteCanonicalInput,
  writeTopicCanonical,
  writeTopicCanonicalIn,
} from './canonical';
export {
  CARD_FIELD_KEYS,
  CARD_STRUCTURED_FIELDS,
  CARD_TEXT_FIELD_TO_CONTENT,
  CARD_TEXT_FIELDS,
  type CardContentField,
  type CardFieldKey,
  type CardFields,
  type CardStructuredField,
  type CardTextField,
  cardFieldsSchema,
  isCardFields,
  splitCardFields,
} from './card-fields';
export {
  type ConflictParty,
  type Declaration,
  type DeclarationInput,
  type DeclareConflictInput,
  declareConflict,
  getConflictParties,
} from './conflicts';
export {
  cardTitlesIn,
  type DecisionQueueRow,
  decisionQueueCompanies,
  decisionQueueRowsIn,
  listDecisionQueue,
  topicIdOfPublicId,
} from './decision-queue';
export {
  type AssessmentSeen,
  type DecideTopicInput,
  type DecisionDeclaration,
  type DecisionResult,
  decideTopic,
} from './decisions';
export { type EscalateTopicInput, escalateTopic, escalationDueAt } from './escalations';
export {
  type MarkMeetingInput,
  type MeetingMarkResult,
  type MeetingMarkView,
  markMeeting,
} from './meetings';
export {
  type AuthorDecision,
  type CardVersionContent,
  getOwnTopic,
  listOwnTopics,
  listRoutingQueue,
  type OwnTopic,
  type QueueGroup,
  type RoutingQueue,
  readCardVersion,
  routingQueueCompanies,
  type TopicFacts,
  type TopicListRow,
  type TopicReader,
  type TopicTransitionView,
  topicOfSubmission,
  topicReadAccess,
  topicReader,
} from './read';
export { type ResubmitInput, type Resubmitted, resubmitTopicIn } from './resubmit';
export {
  type AuthorRef,
  type CanonicalTextView,
  type EscalationView,
  getStaffTopic,
  getTopicAuthorIdentity,
  type OwnDeclarationView,
  openDecisionRoles,
  type StaffDecisionView,
  type StaffTopic,
  type TopicAuthorIdentity,
  type TopicRight,
} from './staff-view';
export {
  applyTransition,
  escalatedAfter,
  isSystemStageCode,
  SYSTEM_STAGE_CODES,
  type SystemStageCode,
  TOPIC_STATES,
  type TopicPosition,
  TRANSITION_ACTIONS,
  TRANSITION_ROLES,
  type TransitionRole,
  transitionTarget,
  transitionToState,
} from './state-machine';
export { formatTopicId, MAX_TOPIC_NUMBER, parseTopicId, TOPIC_ID_RE, topicYear } from './topic-id';
export {
  listStaffTopicsIn,
  type StaffTopicListRow,
  type TopicListFilter,
  type TopicReach,
} from './topic-list';
export { readTopicRow, requireTopicRow, staffResource, type TopicRow, topicAuthoredBy } from './topic-row';
export { type RegisteredTopic, type RegisterTopicInput, registerTopic } from './topics';
