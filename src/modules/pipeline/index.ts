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

export { type AssessManualInput, type AssessManualResult, assessManual } from './assess-manual';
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
  getOwnTopic,
  listOwnTopics,
  listRoutingQueue,
  type OwnTopic,
  type QueueGroup,
  type RoutingQueue,
  routingQueueCompanies,
  type TopicFacts,
  type TopicListRow,
  type TopicReader,
  type TopicTransitionView,
  topicOfSubmission,
  topicReadAccess,
  topicReader,
} from './read';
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
export { type RegisteredTopic, type RegisterTopicInput, registerTopic } from './topics';
