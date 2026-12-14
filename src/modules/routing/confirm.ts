import { authorize, ForbiddenError } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { appendAudit, topicRoutedBody } from '@/modules/audit';
import {
  type CanonicalTexts,
  requireTopicRow,
  staffResource,
  topicAuthoredBy,
  writeTopicCanonicalIn,
} from '@/modules/pipeline';
import { type Db, sql, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import type { RoutingExplanation } from './rules';

// Routing by the protocol office (docs/plans/stage-1.md slice 1.4; §B.2 `route`, `reroute`). The office
// confirms the system's proposal or chooses another company, line, department and curator; a topic with
// a curator can be rerouted. One transaction bound to the actor:
//   1. the policy (topic.route on the topic's current company, its level allowed) and the revision the
//      office saw;
//   2. when the card is not in English and the target company's settings require it
//      (languages.requireHumanCanonicalSummary, on unless set off), the English title and summary
//      written by a person (content.canonical_written each), unless already there for the card in force;
//   3. tema.route_topic: it locks the topic, checks the revision (TT025), the position (TR003), the
//      target company in the office's scope and level (TR002), the line and department (TR004), the
//      curator as a routing candidate (TR005), the proposal (TR006) and the canonical texts (TR007), and
//      writes the routing event, the next revision and the transition;
//   4. the audit entry topic.routed or topic.rerouted on the target company's chain, role protocol
//      office: the routing event, whether it followed the proposal, the place before and after.
// The loaders give the proposal and the candidates as IDs and codes; the screen resolves names.

export interface ConfirmRoutingInput {
  topicId: string;
  /** The topic revision the office saw. */
  expectedRevision: number;
  companyId: string;
  businessLineId?: string | null;
  departmentId?: string | null;
  curatorId?: string | null;
  /** The proposal the form showed, followed or not; null when none was shown. */
  proposalId?: string | null;
  /** The English title and summary written by a person, for a card in another language. */
  canonical?: CanonicalTexts;
}

export interface RoutingResult {
  routingEventId: string;
  action: 'route' | 'reroute';
  /** The topic's revision after routing. */
  revision: number;
  followedProposal: boolean;
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  curatorId: string | null;
  /** The canonical texts written in this transaction. */
  canonical: { field: 'title' | 'summary'; textId: string }[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function optionalId(value: string | null | undefined, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (!UUID_RE.test(value)) throw new DomainError('errors.field.invalid_format', { field });
  return value;
}

function mapRoutingError(error: unknown): never {
  switch ((error as { code?: unknown } | null)?.code) {
    case 'TR001':
    case 'TR010':
      throw new ForbiddenError('topic.route');
    case 'TT025':
      throw new ConflictError();
    case 'TR002':
      throw new DomainError('errors.routing.company_not_allowed');
    case 'TR003':
      throw new DomainError('errors.routing.not_routable');
    case 'TR004':
      throw new DomainError('errors.routing.line_or_department_invalid');
    case 'TR005':
      throw new DomainError('errors.routing.curator_not_candidate');
    case 'TR006':
      throw new DomainError('errors.routing.proposal_mismatch');
    case 'TR007':
      throw new DomainError('errors.routing.canonical_required');
    default:
      throw error;
  }
}

/**
 * Routes or reroutes the topic (see the file comment). Errors: errors.not_found,
 * errors.conflict.stale_revision, ForbiddenError, errors.field.invalid_format, errors.field.required (field
 * companyId), errors.routing.{company_not_allowed, not_routable, line_or_department_invalid,
 * curator_not_candidate, proposal_mismatch, canonical_required}, errors.content.{canonical_not_needed,
 * canonical_exists}, errors.field.too_long (a canonical text).
 */
export async function confirmRouting(
  db: Db,
  actor: Actor,
  input: ConfirmRoutingInput,
): Promise<RoutingResult> {
  const companyId = optionalId(input.companyId, 'companyId');
  if (!companyId) throw new DomainError('errors.field.required', { field: 'companyId' });
  const businessLineId = optionalId(input.businessLineId, 'businessLineId');
  const departmentId = optionalId(input.departmentId, 'departmentId');
  const curatorId = optionalId(input.curatorId, 'curatorId');
  const proposalId = optionalId(input.proposalId, 'proposalId');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, input.topicId);
    if (t.authorId === actor.userId) throw new DomainError('errors.not_found');
    authorize(actor, 'topic.route', staffResource(t));
    if (t.revision !== input.expectedRevision) throw new ConflictError();
    // The topic's author never decides on it (TK003): routing it to them is refused here, not later. The
    // row does not carry the author's ID for staff (topic-row.ts); the database answers yes or no.
    if (curatorId !== null && (await topicAuthoredBy(tx, t.topicId, curatorId))) {
      throw new DomainError('errors.routing.curator_not_candidate');
    }
    const canonical =
      input.canonical && (input.canonical.title !== undefined || input.canonical.summary !== undefined)
        ? await writeTopicCanonicalIn(tx, actor, t, input.canonical)
        : [];
    let row: {
      routing_event_id: string;
      action: 'route' | 'reroute';
      revision: number;
      followed_proposal: boolean;
      from_stage: string;
      to_stage: string;
      before_company_id: string;
      before_business_line_id: string | null;
      before_department_id: string | null;
      before_curator_id: string | null;
    };
    try {
      const { rows } = await sql<typeof row>`
        select * from tema.route_topic(${t.topicId}::uuid, ${t.revision}::int, ${companyId}::uuid,
                                       ${businessLineId}::uuid, ${departmentId}::uuid, ${curatorId}::uuid,
                                       ${proposalId}::uuid)`.execute(tx);
      row = rows[0] as typeof row;
    } catch (error) {
      mapRoutingError(error);
    }
    await appendAudit(tx, {
      companyId,
      ...topicRoutedBody({
        action: row.action,
        topicId: t.topicId,
        submissionId: t.submissionId,
        routingEventId: row.routing_event_id,
        proposalId,
        followedProposal: row.followed_proposal,
        before: {
          companyId: row.before_company_id,
          businessLineId: row.before_business_line_id,
          departmentId: row.before_department_id,
          curatorId: row.before_curator_id,
          stage: row.from_stage,
        },
        after: { companyId, businessLineId, departmentId, curatorId },
        toStage: row.to_stage,
        revision: row.revision,
      }),
      actor: { id: actor.userId, role: 'protocol_office' },
      requestId: actor.requestId ?? null,
    });
    return {
      routingEventId: row.routing_event_id,
      action: row.action,
      revision: row.revision,
      followedProposal: row.followed_proposal,
      companyId,
      businessLineId,
      departmentId,
      curatorId,
      canonical,
    };
  });
}

/** The system's proposal for the topic's current revision, as IDs and codes. */
export interface RoutingProposalView {
  proposalId: string;
  revision: number;
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  curatorId: string | null;
  explanation: RoutingExplanation;
  createdAt: Date;
}

/**
 * The newest proposal for the topic's current revision, or null (none yet, or the topic moved on). For
 * the routing form of the protocol office (topic.route). Errors: errors.not_found, ForbiddenError.
 */
export async function getRoutingProposal(
  db: Db,
  actor: Actor,
  topicId: string,
): Promise<RoutingProposalView | null> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, topicId);
    if (t.authorId === actor.userId) throw new DomainError('errors.not_found');
    authorize(actor, 'topic.route', staffResource(t));
    const p = await tx
      .selectFrom('tema.routing_proposals')
      .select([
        'id',
        'topic_revision',
        'proposed_company_id',
        'proposed_business_line_id',
        'proposed_department_id',
        'proposed_curator_id',
        'explanation',
        'created_at',
      ])
      .where('topic_id', '=', t.topicId)
      .where('topic_revision', '=', t.revision)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .executeTakeFirst();
    if (!p) return null;
    return {
      proposalId: p.id,
      revision: p.topic_revision,
      companyId: p.proposed_company_id,
      businessLineId: p.proposed_business_line_id,
      departmentId: p.proposed_department_id,
      curatorId: p.proposed_curator_id,
      explanation: p.explanation as RoutingExplanation,
      createdAt: p.created_at,
    };
  });
}

/** A curator a topic of the company and line may be routed to (tema.routing_candidates). */
export interface RoutingCandidateView {
  membershipId: string;
  userId: string;
  maxConfidentiality: number;
  /** The line's default curator. */
  defaultCurator: boolean;
}

/**
 * The routing candidates of a company and line, for the protocol office of that company (TR010
 * otherwise). With `level`, only memberships at or above it. User IDs only: the screen resolves names.
 * Errors: errors.field.invalid_format, ForbiddenError.
 */
export async function listRoutingCandidates(
  db: Db,
  actor: Actor,
  input: { companyId: string; businessLineId?: string | null; level?: number },
): Promise<RoutingCandidateView[]> {
  const companyId = optionalId(input.companyId, 'companyId');
  if (!companyId) throw new DomainError('errors.field.required', { field: 'companyId' });
  const businessLineId = optionalId(input.businessLineId, 'businessLineId');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    try {
      const { rows } = await sql<{
        membership_id: string;
        user_id: string;
        max_confidentiality: number;
        default_curator: boolean;
      }>`select * from tema.routing_candidates(${companyId}::uuid, ${businessLineId}::uuid)`.execute(tx);
      return rows
        .filter((r) => input.level === undefined || Number(r.max_confidentiality) >= input.level)
        .map((r) => ({
          membershipId: r.membership_id,
          userId: r.user_id,
          maxConfidentiality: Number(r.max_confidentiality),
          defaultCurator: r.default_curator,
        }));
    } catch (error) {
      mapRoutingError(error);
    }
  });
}
