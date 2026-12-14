// Routing module (docs/plans/stage-1.md slice 1.4, §E.1, §D.1): where a scored topic goes. May depend on
// audit, config and pipeline (and the access leaf files policy.ts and types.ts). A proposal is advice:
// only the protocol office routes.
//
// Exported API (slice 1.4):
//   pure rules (rules.ts): chooseCompany, chooseLine, chooseCurator, explain; LineMatcher is the shape of
//     the intake module's prefill.matchDictionary, which the composition root passes in
//   proposeRouting(tx, { topicId, matcher }) -> ProposeRoutingResult
//     the worker (scoring job, tema_worker, no actor): a tema.routing_proposals row for the current
//     revision and audit routing.proposed as the system, on the topic's current company chain
//   confirmRouting(db, actor, { topicId, expectedRevision, companyId, businessLineId?, departmentId?,
//     curatorId?, proposalId?, canonical? }) -> RoutingResult
//     the protocol office: content.canonical_written (when texts are given), tema.route_topic, audit
//     topic.routed or topic.rerouted on the target company's chain
//   getRoutingProposal(db, actor, topicId) -> RoutingProposalView | null (topic.route; IDs and codes)
//   listRoutingCandidates(db, actor, { companyId, businessLineId?, level? }) -> RoutingCandidateView[]
//     (the protocol office of the company; user IDs only)
//
// Error codes (DomainError, catalog namespace errors): errors.routing.{company_not_allowed, not_routable,
// line_or_department_invalid, curator_not_candidate, proposal_mismatch, canonical_required};
// errors.content.{canonical_not_needed, canonical_exists}; errors.not_found, errors.forbidden,
// errors.auth.two_factor_required, errors.conflict.stale_revision, errors.field.{required,
// invalid_format, too_long}.

export {
  type ConfirmRoutingInput,
  confirmRouting,
  getRoutingProposal,
  listRoutingCandidates,
  type RoutingCandidateView,
  type RoutingProposalView,
  type RoutingResult,
} from './confirm';
export { type ProposeRoutingResult, proposeRouting } from './propose';
export {
  chooseCompany,
  chooseCurator,
  chooseLine,
  explain,
  type LineChoice,
  type LineMatcher,
  type RoutingCandidate,
  type RoutingExplanation,
  type RoutingLine,
  type RoutingRuleId,
} from './rules';
