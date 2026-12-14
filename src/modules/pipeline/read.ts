import { type Actor, actingRole, authorize, can, effectiveRoles, ForbiddenError } from '@/modules/access';
import { type ReadReach, recordView } from '@/modules/audit';
import { readOriginals, readOriginalsOf } from '@/modules/content';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type {
  AssessmentMode,
  AssessmentReason,
  ConfidentialityLevel,
  LanguageSource,
  RoleCode,
  TopicState,
  TransitionAction,
} from '@/platform/schema';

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

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The facts of a topic that decide who may read it. */
export interface TopicFacts {
  topicId: string;
  submissionId: string;
  authorId: string;
  /** The submission company: the chain of the author's entries. */
  authorCompanyId: string;
  /** The current company: the proposed company, or the holding while unrouted. */
  companyId: string;
  confidentiality: ConfidentialityLevel;
}

/** How the actor reads a topic: the role, the company whose scope it runs under and the reach. */
export interface TopicReader {
  role: RoleCode;
  companyId: string;
  reach: ReadReach;
}

async function topicFacts(tx: Tx, topicId: string): Promise<TopicFacts | null> {
  if (typeof topicId !== 'string' || !UUID_RE.test(topicId)) return null;
  const row = await tx
    .selectFrom('tema.topics')
    .select(['id', 'submission_id', 'author_id', 'author_company_id', 'company_id', 'confidentiality'])
    .where('id', '=', topicId)
    .executeTakeFirst();
  return row
    ? {
        topicId: row.id,
        submissionId: row.submission_id,
        authorId: row.author_id,
        authorCompanyId: row.author_company_id,
        companyId: row.company_id,
        confidentiality: row.confidentiality,
      }
    : null;
}

/**
 * Who reads the topic, and how: its author as `author` on the submission company (reach `own`), else
 * the protocol office in the topic's company scope up to its level (reach `company` when the role's
 * membership is in the topic's company, else `subtree`). ForbiddenError otherwise.
 */
export function topicReader(actor: Actor, facts: TopicFacts): TopicReader {
  const own = {
    companyId: facts.authorCompanyId,
    ownerId: facts.authorId,
    confidentiality: facts.confidentiality,
  };
  if (facts.authorId === actor.userId && can(actor, 'topic.read', own)) {
    return { role: 'author', companyId: facts.authorCompanyId, reach: 'own' };
  }
  const staff = {
    companyId: facts.companyId,
    ownerId: facts.authorId,
    confidentiality: facts.confidentiality,
  };
  authorize(actor, 'topic.read', staff);
  const role = actingRole(actor, 'topic.read', staff);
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
  const facts = await topicFacts(tx, topicId);
  if (!facts) throw new DomainError('errors.not_found');
  return { facts, reader: topicReader(actor, facts) };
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
  createdAt: Date;
}

/**
 * The author's own topic page. Records topic.viewed (subject: the topic; scope own_card:own; the
 * submission company, role author) before returning. Errors: errors.not_found, ForbiddenError.
 */
export async function getOwnTopic(db: Db, actor: Actor, topicId: string): Promise<OwnTopic> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const facts = await topicFacts(tx, topicId);
    if (!facts || facts.authorId !== actor.userId) throw new DomainError('errors.not_found');
    authorize(actor, 'topic.read', {
      companyId: facts.authorCompanyId,
      ownerId: facts.authorId,
      confidentiality: facts.confidentiality,
    });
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
