import type { Resource } from '@/modules/access/policy';
import { sql, type Tx } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type {
  AssessmentMode,
  AssessmentReason,
  ConfidentialityLevel,
  LanguageSource,
  TopicState,
} from '@/platform/schema';

// A topic as the policy and the state machine see it (slice 1.4): every attribute a relation predicate
// needs (docs/plans/stage-1.md §C.2; `resourceOf` in tests/access-rls-parity.test.ts) and the position of
// the topic. Read in the actor's transaction: row-level security (tema.topic_visible_to_actor) decides
// whether the row is there at all, so an invisible topic reads as not found. Internal to the module.
//
// tema_app has no UPDATE on tema.topics, so nothing here locks the row: the SQL functions that move a
// topic (tema.route_topic, tema.decide_topic, tema.resubmit_topic) lock it and check the revision the
// caller read (TT025).
//
// Who wrote the topic stays out of staff memory (slice 1.4 review fix; §B.4 "Author identity"): the row
// carries the author's user ID only when the reader is the author, or the system (no actor: the worker's
// routing proposal, which must not propose the author as curator). Staff code gets null and asks
// topicAuthoredBy when it must know whether a given person wrote the topic; the identity view reads the
// ID with readTopicAuthorId after its read event. The column itself is still readable by tema_app until
// the security fix round (column grants; DL-F05 in docs/security/stage-0-check.md).

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface TopicRow {
  topicId: string;
  publicId: string;
  submissionId: string;
  /** The author's user ID when the reader is the author or the system; null for staff (see above). */
  authorId: string | null;
  /** The submission company: the chain of the author's entries. */
  authorCompanyId: string;
  /** The current company: the proposed company or the holding until routed, then the routed company. */
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  curatorId: string | null;
  routedAt: Date | null;
  openEscalationId: string | null;
  confidentiality: ConfidentialityLevel;
  /** Stage code (a system stage). */
  stage: string;
  state: TopicState;
  revision: number;
  cardVersionId: string;
  originalLanguage: string;
  languageSource: LanguageSource;
  assessmentMode: AssessmentMode;
  assessmentReason: AssessmentReason | null;
  createdAt: Date;
}

/** The topic as the actor's transaction sees it, or null (no such topic, or not visible). */
export async function readTopicRow(tx: Tx, topicId: string): Promise<TopicRow | null> {
  if (typeof topicId !== 'string' || !UUID_RE.test(topicId)) return null;
  const r = await tx
    .selectFrom('tema.topics as t')
    .innerJoin('tema.stages as s', 's.id', 't.stage_id')
    .select([
      't.id',
      't.public_id',
      't.submission_id',
      sql<string | null>`case when tema.actor_id() is null or t.author_id = tema.actor_id()
                              then t.author_id end`.as('author_id'),
      't.author_company_id',
      't.company_id',
      't.business_line_id',
      't.department_id',
      't.curator_id',
      't.routed_at',
      't.open_escalation_id',
      't.confidentiality',
      's.code as stage',
      't.state',
      't.revision',
      't.card_version_id',
      't.original_language',
      't.language_source',
      't.assessment_mode',
      't.assessment_reason',
      't.created_at',
    ])
    .where('t.id', '=', topicId)
    .executeTakeFirst();
  if (!r) return null;
  return {
    topicId: r.id,
    publicId: r.public_id,
    submissionId: r.submission_id,
    authorId: r.author_id,
    authorCompanyId: r.author_company_id,
    companyId: r.company_id,
    businessLineId: r.business_line_id,
    departmentId: r.department_id,
    curatorId: r.curator_id,
    routedAt: r.routed_at,
    openEscalationId: r.open_escalation_id,
    confidentiality: r.confidentiality,
    stage: r.stage,
    state: r.state,
    revision: r.revision,
    cardVersionId: r.card_version_id,
    originalLanguage: r.original_language,
    languageSource: r.language_source,
    assessmentMode: r.assessment_mode,
    assessmentReason: r.assessment_reason,
    createdAt: r.created_at,
  };
}

/**
 * Whether the person wrote the topic, without returning who did: the routing form refuses the author as
 * curator (TK003 would refuse their decision later). False for a topic the actor does not see.
 */
export async function topicAuthoredBy(tx: Tx, topicId: string, userId: string): Promise<boolean> {
  if (!UUID_RE.test(topicId) || !UUID_RE.test(userId)) return false;
  const { rows } = await sql<{ yes: boolean }>`
    select exists (select 1 from tema.topics where id = ${topicId}::uuid and author_id = ${userId}::uuid) as yes`.execute(
    tx,
  );
  return rows[0]?.yes === true;
}

/**
 * The author's user ID, for the identity view (getTopicAuthorIdentity) once it has authorized
 * topic.read_author_identity and recorded its read event. Internal to the module.
 */
export async function readTopicAuthorId(tx: Tx, topicId: string): Promise<string | null> {
  if (!UUID_RE.test(topicId)) return null;
  const row = await tx
    .selectFrom('tema.topics')
    .select('author_id')
    .where('id', '=', topicId)
    .executeTakeFirst();
  return row?.author_id ?? null;
}

/** readTopicRow, or errors.not_found. */
export async function requireTopicRow(tx: Tx, topicId: string): Promise<TopicRow> {
  const row = await readTopicRow(tx, topicId);
  if (!row) throw new DomainError('errors.not_found');
  return row;
}

/** The topic as a staff member's resource: the current company and every relation attribute. */
export function staffResource(t: TopicRow): Resource {
  return {
    companyId: t.companyId,
    ownerId: t.authorId,
    confidentiality: t.confidentiality,
    curatorId: t.curatorId,
    businessLineId: t.businessLineId,
    departmentId: t.departmentId,
    routed: t.routedAt !== null,
    escalated: t.openEscalationId !== null,
    state: t.state,
  };
}

/** The topic as its author's resource: the submission company (the author's own actions). */
export function authorResource(t: TopicRow): Resource {
  return { ...staffResource(t), companyId: t.authorCompanyId };
}

/** The topic's position for the state machine. */
export function positionOf(t: TopicRow): { stage: string; state: TopicState; escalated: boolean } {
  return { stage: t.stage, state: t.state, escalated: t.openEscalationId !== null };
}

/** The SQLSTATE of a driver error, if any. */
export function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
}
