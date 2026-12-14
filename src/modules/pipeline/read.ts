import { type Actor, actingRole, authorize, can, effectiveRoles, ForbiddenError } from '@/modules/access';
import { type ReadReach, recordView } from '@/modules/audit';
import { readOriginals, readOriginalsOf } from '@/modules/content';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type {
  AssessmentMode,
  AssessmentReason,
  ConfidentialityLevel,
  DeciderRole,
  DecisionKind,
  LanguageSource,
  RoleCode,
  TopicState,
  TransitionAction,
} from '@/platform/schema';
import { authorResource, readTopicRow, staffResource, type TopicRow } from './topic-row';

// The read lane of slice 1.3 (docs/plans/stage-1.md §F.0.2): the author's own topic page and the routing
// queue of the protocol office. Each loader authorises, opens the actor's transaction, writes its read
// event (audit.read_events, through recordView) and only then reads the content: a read event that
// cannot be written means nothing is returned. The queue is a list: one event for the company whose
// scope the query ran under, never one per row. Row-level security is the backstop: the author reads
// their own topics, the protocol office the topics of its companies up to its level.
//
// Loaders return codes, IDs, ordinals and the author's own words, never interface text: the stage is
// its code, the queue group is `unassigned` or a company ID, and the page renders them from the catalog
// and the dictionary. The segment viewer is the intake module's (it owns the segments); it asks
// topicReadAccess here for the topic's facts and the reader's role.
//
// Slice 1.4 widens the readers to every staff role of §B.4 (tema.topic_visible_to_actor in row-level
// security; topicReader below with every relation attribute), adds the author's result to the author's
// page (tema.author_topic_decisions: reason and comment, never the decider), and marks a queue row whose
// resubmission changed its company ("Re-routing required"). The staff views are in staff-view.ts.

/** The facts of a topic that decide who may read it and how (a TopicRow, topic-row.ts). */
export type TopicFacts = TopicRow;

/** How the actor reads a topic: the role, the company whose scope it runs under and the reach. */
export interface TopicReader {
  role: RoleCode;
  companyId: string;
  reach: ReadReach;
}

/**
 * Who reads the topic, and how: its author as `author` on the submission company (reach `own`), else a
 * staff role that the relations of slice 1.4 allow topic.read on the topic's current company (protocol
 * office, top executive and auditor up to their level; a curator on a routed topic of their line or
 * assigned to them; a department member of the topic's line and department). The reach is `company`
 * when the role's membership is in the topic's company, else `subtree`. ForbiddenError otherwise.
 * Row-level security (tema.topic_visible_to_actor) is the same rule in SQL (tests/access-rls-parity).
 */
export function topicReader(actor: Actor, facts: TopicFacts): TopicReader {
  const own = authorResource(facts);
  if (facts.authorId === actor.userId && can(actor, 'topic.read', own)) {
    return { role: 'author', companyId: facts.authorCompanyId, reach: 'own' };
  }
  return staffReader(actor, facts, 'topic.read');
}

/** The staff role the actor acts in for `action` on the topic, with its reach; ForbiddenError otherwise. */
export function staffReader(
  actor: Actor,
  facts: TopicFacts,
  action: 'topic.read' | 'topic.read_author_identity' | 'attachment.read',
): TopicReader {
  const staff = staffResource(facts);
  authorize(actor, action, staff);
  const role = actingRole(actor, action, staff);
  if (!role) throw new Error('unreachable: authorised without a role');
  return {
    role: role.role,
    companyId: facts.companyId,
    reach: role.companyId === facts.companyId ? 'company' : 'subtree',
  };
}

/**
 * The facts of a topic visible to the actor and how the actor reads it, in the actor's transaction (for
 * the intake module's segment viewer). Errors: errors.not_found (no such topic, or row-level security
 * hides it), ForbiddenError.
 */
export async function topicReadAccess(
  tx: Tx,
  actor: Actor,
  topicId: string,
): Promise<{ facts: TopicFacts; reader: TopicReader }> {
  const facts = await readTopicRow(tx, topicId);
  if (!facts) throw new DomainError('errors.not_found');
  return { facts, reader: topicReader(actor, facts) };
}

/** A card version as stored: its structured fields and its free text (content field → original text). */
export interface CardVersionContent {
  fields: Record<string, unknown>;
  texts: Record<string, string>;
}

/**
 * The structured fields and the free-text originals of a card version, in the caller's transaction (the
 * staff view; the routing rules, as the worker). Errors: errors.not_found (no such version, or hidden).
 */
export async function readCardVersion(tx: Tx, cardVersionId: string): Promise<CardVersionContent> {
  const version = await tx
    .selectFrom('tema.topic_card_versions')
    .select('fields')
    .where('id', '=', cardVersionId)
    .executeTakeFirst();
  if (!version) throw new DomainError('errors.not_found');
  const texts = await readOriginals(tx, { ownerType: 'card', ownerId: cardVersionId });
  return {
    fields: version.fields as Record<string, unknown>,
    texts: Object.fromEntries(texts.map((x) => [x.field, x.text])),
  };
}

/** The topic of a submission, once registered (the intake module's view of its own submission). */
export async function topicOfSubmission(tx: Tx, submissionId: string): Promise<string | null> {
  const row = await tx
    .selectFrom('tema.topics')
    .select('id')
    .where('submission_id', '=', submissionId)
    .executeTakeFirst();
  return row?.id ?? null;
}

export interface TopicTransitionView {
  revision: number;
  action: TransitionAction;
  /** Stage code after the transition. */
  toStage: string;
  toState: TopicState;
  actorRole: RoleCode | 'system';
  createdAt: Date;
}

/** The author's own topic page: codes, IDs and the author's own words. */
export interface OwnTopic {
  topicId: string;
  publicId: string;
  submissionId: string;
  companyId: string;
  authorCompanyId: string;
  confidentiality: ConfidentialityLevel;
  /** Stage code (a system stage such as `new`), rendered from the catalog. */
  stage: string;
  state: TopicState;
  assessmentMode: AssessmentMode;
  assessmentReason: AssessmentReason | null;
  originalLanguage: string;
  languageSource: LanguageSource;
  revision: number;
  /** Structured card fields of the version in force. */
  card: Record<string, unknown>;
  /** The card's free text: content field → original text, in the original language. */
  texts: Record<string, string>;
  transitions: TopicTransitionView[];
  /** The author's result: every decision on the topic, with reason and comment, never the decider. */
  decisions: AuthorDecision[];
  createdAt: Date;
}

/** A decision as its topic's author reads it (tema.author_topic_decisions). */
export interface AuthorDecision {
  decisionId: string;
  /** The topic revision the decision was made on. */
  revision: number;
  kind: DecisionKind;
  /** The decider's role code (curator, top_executive): never who decided. */
  actorRole: DeciderRole;
  decidedAt: Date;
  /** The rejection reason (dictionary), whatever its state now; null for other kinds. */
  reasonId: string | null;
  /** The reason's names per locale (dictionary data); the page picks the reader's locale. */
  reasonNames: Record<string, string> | null;
  /** The comment: its original first, then any translation (slices 1.6, 1.14); none for an escalation. */
  comments: { textId: string; locale: string; text: string; engine: string; isOriginal: boolean }[];
}

/** The author's result on their own topic, in the author's transaction (TL003 for anyone else). */
async function authorDecisions(tx: Tx, topicId: string): Promise<AuthorDecision[]> {
  const { rows } = await sql<{
    decision_id: string;
    topic_revision: number;
    kind: DecisionKind;
    actor_role: DeciderRole;
    decided_at: Date;
    reason_id: string | null;
    reason_name_i18n: Record<string, string> | null;
    comment_texts: { text_id: string; locale: string; text: string; engine: string; is_original: boolean }[];
  }>`select * from tema.author_topic_decisions(${topicId}::uuid)`.execute(tx);
  return rows.map((r) => ({
    decisionId: r.decision_id,
    revision: r.topic_revision,
    kind: r.kind,
    actorRole: r.actor_role,
    decidedAt: r.decided_at,
    reasonId: r.reason_id,
    reasonNames: r.reason_name_i18n,
    // An escalation's comment is a note to the top executive, never the author's (slice 1.4 review fix):
    // the database returns none (migration 20261214231300); this is the second guard.
    comments: (r.kind === 'escalate' ? [] : r.comment_texts).map((c) => ({
      textId: c.text_id,
      locale: c.locale,
      text: c.text,
      engine: c.engine,
      isOriginal: c.is_original,
    })),
  }));
}

/**
 * The author's own topic page. Records topic.viewed (subject: the topic; scope own_card:own; the
 * submission company, role author) before returning. Errors: errors.not_found, ForbiddenError.
 */
export async function getOwnTopic(db: Db, actor: Actor, topicId: string): Promise<OwnTopic> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const facts = await readTopicRow(tx, topicId);
    if (!facts || facts.authorId !== actor.userId) throw new DomainError('errors.not_found');
    authorize(actor, 'topic.read', authorResource(facts));
    await recordView(
      tx,
      'topic.viewed',
      {
        companyId: facts.authorCompanyId,
        id: facts.topicId,
        actorRole: 'author',
        requestId: actor.requestId,
      },
      'own',
    );
    const t = await tx
      .selectFrom('tema.topics as t')
      .innerJoin('tema.stages as s', 's.id', 't.stage_id')
      .innerJoin('tema.topic_card_versions as v', 'v.id', 't.card_version_id')
      .select([
        't.id',
        't.public_id',
        't.submission_id',
        't.company_id',
        't.author_company_id',
        't.confidentiality',
        's.code as stage',
        't.state',
        't.assessment_mode',
        't.assessment_reason',
        't.original_language',
        't.language_source',
        't.revision',
        't.card_version_id',
        'v.fields',
        't.created_at',
      ])
      .where('t.id', '=', facts.topicId)
      .executeTakeFirstOrThrow();
    const texts = await readOriginals(tx, { ownerType: 'card', ownerId: t.card_version_id });
    const transitions = await tx
      .selectFrom('tema.stage_transitions as x')
      .innerJoin('tema.stages as s', 's.id', 'x.to_stage_id')
      .select(['x.revision', 'x.action', 's.code as to_stage', 'x.to_state', 'x.actor_role', 'x.created_at'])
      .where('x.topic_id', '=', facts.topicId)
      .orderBy('x.revision')
      .execute();
    const decisions = await authorDecisions(tx, facts.topicId);
    return {
      topicId: t.id,
      publicId: t.public_id,
      submissionId: t.submission_id,
      companyId: t.company_id,
      authorCompanyId: t.author_company_id,
      confidentiality: t.confidentiality,
      stage: t.stage,
      state: t.state,
      assessmentMode: t.assessment_mode,
      assessmentReason: t.assessment_reason,
      originalLanguage: t.original_language,
      languageSource: t.language_source,
      revision: t.revision,
      card: t.fields as Record<string, unknown>,
      texts: Object.fromEntries(texts.map((x) => [x.field, x.text])),
      transitions: transitions.map((x) => ({
        revision: x.revision,
        action: x.action,
        toStage: x.to_stage,
        toState: x.to_state,
        actorRole: x.actor_role,
        createdAt: x.created_at,
      })),
      decisions,
      createdAt: t.created_at,
    };
  });
}

/** A row of the author's cabinet or of the routing queue. */
export interface TopicListRow {
  topicId: string;
  publicId: string;
  companyId: string;
  confidentiality: ConfidentialityLevel;
  stage: string;
  state: TopicState;
  assessmentMode: AssessmentMode;
  assessmentReason: AssessmentReason | null;
  originalLanguage: string;
  /** The card title in the original language (the author's words), or null when the card has none. */
  title: string | null;
  /** The topic revision (a routing form sends it back as the revision it saw). */
  revision: number;
  /** The last move was a resubmission that changed the company: the queue shows "Re-routing required". */
  reroutingRequired: boolean;
  createdAt: Date;
}

async function listRows(tx: Tx, where: (q: ReturnType<typeof baseList>) => ReturnType<typeof baseList>) {
  const rows = await where(baseList(tx)).orderBy('t.created_at', 'desc').orderBy('t.id', 'desc').execute();
  const titles = await readOriginalsOf(tx, {
    ownerType: 'card',
    ownerIds: rows.map((r) => r.card_version_id),
    fields: ['title'],
  });
  const titleOf = new Map(titles.map((x) => [x.ownerId, x.text]));
  return rows.map((r) => ({
    topicId: r.id,
    publicId: r.public_id,
    companyId: r.company_id,
    confidentiality: r.confidentiality,
    stage: r.stage,
    state: r.state,
    assessmentMode: r.assessment_mode,
    assessmentReason: r.assessment_reason,
    originalLanguage: r.original_language,
    title: titleOf.get(r.card_version_id) ?? null,
    revision: r.revision,
    reroutingRequired: r.rerouting_required === true,
    createdAt: r.created_at,
  }));
}

function baseList(tx: Tx) {
  return tx
    .selectFrom('tema.topics as t')
    .innerJoin('tema.stages as s', 's.id', 't.stage_id')
    .select([
      't.id',
      't.public_id',
      't.company_id',
      't.confidentiality',
      's.code as stage',
      't.state',
      't.assessment_mode',
      't.assessment_reason',
      't.original_language',
      't.card_version_id',
      't.revision',
      sql<boolean>`exists (select 1 from tema.stage_transitions x
                            where x.topic_id = t.id and x.revision = t.revision
                              and x.action = 'resubmit_reroute')`.as('rerouting_required'),
      't.created_at',
    ]);
}

/** The author's cabinet: their own topics, newest first. Own records: no read event. */
export async function listOwnTopics(db: Db, actor: Actor): Promise<TopicListRow[]> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, (tx) =>
    listRows(tx, (q) => q.where('t.author_id', '=', actor.userId)),
  );
}

/** The companies whose routing queue the actor may open: the company of each protocol-office role. */
export function routingQueueCompanies(actor: Actor): string[] {
  return [
    ...new Set(
      effectiveRoles(actor)
        .filter((r) => r.role === 'protocol_office')
        .map((r) => r.companyId),
    ),
  ];
}

/** The queue group of a topic: `unassigned` while the topic has no proposed company, else its company. */
export type QueueGroup = 'unassigned' | string;

export interface RoutingQueue {
  /** The company whose scope the queue ran under. */
  companyId: string;
  groups: { group: QueueGroup; topics: TopicListRow[] }[];
}

/**
 * The read-only routing queue of slice 1.3 (routing itself is slice 1.4): the topics not routed yet in
 * the company and its subsidiaries that the actor's level allows, grouped `unassigned` first, then by
 * company ID. Records routing.queue_viewed (subject: the company; scope list:subtree) before returning.
 * Errors: ForbiddenError (no protocol-office role in that company, or no second factor).
 */
export async function listRoutingQueue(
  db: Db,
  actor: Actor,
  options: { companyId: string },
): Promise<RoutingQueue> {
  const role = effectiveRoles(actor).find(
    (r) => r.role === 'protocol_office' && r.companyId === options.companyId,
  );
  if (!role) {
    const withSecondFactor =
      !actor.twoFactorEnabled &&
      actor.roles.some((r) => r.role === 'protocol_office' && r.companyId === options.companyId);
    throw new ForbiddenError('topic.read', withSecondFactor ? 'two_factor_required' : 'not_permitted');
  }
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    await recordView(
      tx,
      'routing.queue_viewed',
      {
        companyId: options.companyId,
        id: options.companyId,
        actorRole: 'protocol_office',
        requestId: actor.requestId,
      },
      'subtree',
    );
    const holding = await sql<{ id: string }>`select tema.holding_id() as id`.execute(tx);
    const holdingId = holding.rows[0]?.id ?? null;
    const scope = role.scopeCompanyIds;
    const rows = await listRows(tx, (q) =>
      q
        .where('t.routed_at', 'is', null)
        .where('t.state', '=', 'active')
        .where('t.company_id', 'in', scope.length > 0 ? scope : [options.companyId])
        .where('t.confidentiality', '<=', role.maxConfidentiality as ConfidentialityLevel),
    );
    const groups = new Map<QueueGroup, TopicListRow[]>();
    for (const row of rows) {
      const group: QueueGroup = row.companyId === holdingId ? 'unassigned' : row.companyId;
      groups.set(group, [...(groups.get(group) ?? []), row]);
    }
    const ordered = [...groups.entries()].sort(([a], [b]) =>
      a === 'unassigned' ? -1 : b === 'unassigned' ? 1 : a < b ? -1 : a > b ? 1 : 0,
    );
    return { companyId: options.companyId, groups: ordered.map(([group, topics]) => ({ group, topics })) };
  });
}
