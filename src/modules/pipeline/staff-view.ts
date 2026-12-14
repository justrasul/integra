import { type Actor, can } from '@/modules/access';
import { recordView } from '@/modules/audit';
import { readOriginals } from '@/modules/content';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type {
  AssessmentMode,
  AssessmentReason,
  ConfidentialityLevel,
  DeciderRole,
  DecisionKind,
  LanguageSource,
  TopicState,
} from '@/platform/schema';
import { type MeetingMarkView, readMeetingMarksIn } from './meetings';
import { staffReader, type TopicReader, type TopicTransitionView } from './read';
import { transitionTarget } from './state-machine';
import { positionOf, readTopicAuthorId, readTopicRow, staffResource, type TopicRow } from './topic-row';

// The staff side of a topic (docs/plans/stage-1.md slice 1.4, §B.4, §F.0.2): the topic view of the
// protocol office, curators, department members, the top executive and the auditor role, and the
// author-identity view. Each loader authorises, writes its read event first (topic.viewed with view
// `card`; topic.author_viewed with view `author_identity`) and only then reads the content: a read event
// that cannot be written means nothing is returned.
//
// The staff view shows the author only as a role code (external, employee) and the author company
// (tema.topic_author_ref), never who: the name is shown at the logged conflict step
// (tema.conflict_parties, conflicts.ts) and on the identity view for the roles that hold
// topic.read_author_identity (protocol office, auditor). Transitions and decisions name the role that
// acted, never the person. Loaders return codes, IDs and people's own words, never interface text.

/** The author on a staff screen: a role code and a company, never who. */
export interface AuthorRef {
  /** users.kind: `external` or `employee`. */
  roleCode: 'external' | 'employee';
  companyId: string;
}

/** A decision as staff read it: the role that decided, never the person. */
export interface StaffDecisionView {
  decisionId: string;
  revision: number;
  kind: DecisionKind;
  actorRole: DeciderRole;
  decidedAt: Date;
  reasonId: string | null;
  /** The comment's original text, or null when the decision has none. */
  comment: { textId: string; locale: string; text: string } | null;
}

/** The open escalation of a topic. */
export interface EscalationView {
  escalationId: string;
  raisedAt: Date;
  /** Null: no SLA entry applies (slice 1.4 sets none, see escalations.ts). */
  dueAt: Date | null;
}

/** A canonical English title or summary written by a person. */
export interface CanonicalTextView {
  textId: string;
  text: string;
  /** Written for the original in force (same source hash): routing accepts it. */
  current: boolean;
}

/** A right the actor holds on the topic (tema.topic_rights): the action, the role and the reach. */
export interface TopicRight {
  action: string;
  roleCode: string;
  reach: 'company' | 'subtree' | 'own';
}

/** The staff topic view: codes, IDs, ordinals and people's own words. */
export interface StaffTopic {
  topicId: string;
  publicId: string;
  submissionId: string;
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  curatorId: string | null;
  routedAt: Date | null;
  confidentiality: ConfidentialityLevel;
  /** Stage code (a system stage). */
  stage: string;
  state: TopicState;
  escalation: EscalationView | null;
  assessmentMode: AssessmentMode;
  assessmentReason: AssessmentReason | null;
  originalLanguage: string;
  languageSource: LanguageSource;
  revision: number;
  cardVersionId: string;
  /** Structured card fields of the version in force. */
  card: Record<string, unknown>;
  /** The card's free text: content field → original text, in the original language. */
  texts: Record<string, string>;
  /** Human canonical English title and summary, when the original is in another language. */
  canonical: Partial<Record<'title' | 'summary', CanonicalTextView>>;
  author: AuthorRef;
  /** How the actor reads the topic. */
  reader: TopicReader;
  rights: TopicRight[];
  /** The decider roles for which the state machine leaves a decision open now (with the right to decide). */
  decisionRoles: DeciderRole[];
  /** The last move was a resubmission that changed the company ("Re-routing required"). */
  reroutingRequired: boolean;
  transitions: TopicTransitionView[];
  decisions: StaffDecisionView[];
  /** The actor's own declaration for the current revision (the conflict step), or null. */
  ownDeclaration: OwnDeclarationView | null;
  /** The actor declared a conflict on this topic at any revision: every later decision is blocked (TK003). */
  conflictDeclared: boolean;
  /** "Meeting held" marks, newest first, with the role that marked (slice 1.5); never the person. */
  meetings: MeetingMarkView[];
  /**
   * The author's interface locale code (tema.topic_author_locale), for the decider's preview of what the
   * author will read; null when the actor has no decision open (slice 1.4 review fix).
   */
  authorLocale: string | null;
  createdAt: Date;
}

/** The actor's own conflict declaration (tema.conflict_declarations): codes and IDs only. */
export interface OwnDeclarationView {
  declarationId: string;
  revision: number;
  hasConflict: boolean;
  relation: 'none' | 'financial' | 'family' | 'employment' | 'other';
}

const DECIDER_ROLES: readonly DeciderRole[] = ['curator', 'top_executive'];
const DECISION_KINDS = ['take', 'rework', 'reject', 'escalate'] as const;

/**
 * The decider roles the actor may act in on the topic now: the relation allows topic.decide in that role
 * (policy.ts), and the state machine leaves that role a decision in the topic's position (as
 * tema.topic_decision_open). The conflict step and its parties are offered only for these roles.
 */
export function openDecisionRoles(actor: Actor, t: TopicRow): DeciderRole[] {
  const resource = staffResource(t);
  const p = positionOf(t);
  return DECIDER_ROLES.filter((role) => {
    const inRole = { ...actor, roles: actor.roles.filter((r) => r.role === role) };
    if (!can(inRole, 'topic.decide', resource)) return false;
    return DECISION_KINDS.some((k) => transitionTarget(k, p.stage, p.state, p.escalated, role) !== null);
  });
}

/** The author's interface locale code (tema.topic_author_locale; TL002 when not visible). */
async function topicAuthorLocale(tx: Tx, topicId: string): Promise<string | null> {
  const { rows } = await sql<{ locale: string | null }>`
    select tema.topic_author_locale(${topicId}::uuid) as locale`.execute(tx);
  return rows[0]?.locale ?? null;
}

/** The author as a role code and the author company (tema.topic_author_ref; TL002 when not visible). */
async function authorRef(tx: Tx, topicId: string): Promise<AuthorRef> {
  const { rows } = await sql<{ role_code: 'external' | 'employee'; company_id: string }>`
    select * from tema.topic_author_ref(${topicId}::uuid)`.execute(tx);
  const row = rows[0];
  if (!row) throw new DomainError('errors.not_found');
  return { roleCode: row.role_code, companyId: row.company_id };
}

/**
 * The staff topic view. Records topic.viewed (subject: the topic; scope card:<company|subtree>; the
 * topic's company, in the reading role) before the content is read. The topic's author reads their own
 * topic through getOwnTopic: here it reads as not found. Errors: errors.not_found (no such topic, not
 * visible, or the actor's own), ForbiddenError.
 */
export async function getStaffTopic(db: Db, actor: Actor, topicId: string): Promise<StaffTopic> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await readTopicRow(tx, topicId);
    if (!t || t.authorId === actor.userId) throw new DomainError('errors.not_found');
    const reader = staffReader(actor, t, 'topic.read');
    await recordView(
      tx,
      'topic.viewed.card',
      { companyId: t.companyId, id: t.topicId, actorRole: reader.role, requestId: actor.requestId },
      reader.reach,
    );
    const version = await tx
      .selectFrom('tema.topic_card_versions')
      .select('fields')
      .where('id', '=', t.cardVersionId)
      .executeTakeFirstOrThrow();
    const texts = await readOriginals(tx, { ownerType: 'card', ownerId: t.cardVersionId });
    const canonicalRows = await tx
      .selectFrom('tema.content_texts')
      .select(['id', 'field', 'text', 'source_sha256', 'created_at'])
      .where('owner_type', '=', 'card')
      .where('owner_id', '=', t.cardVersionId)
      .where('is_canonical', '=', true)
      .where('engine', '=', 'human')
      .where('field', 'in', ['title', 'summary'])
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const canonical: StaffTopic['canonical'] = {};
    for (const field of ['title', 'summary'] as const) {
      const original = texts.find((x) => x.field === field);
      const row = canonicalRows.find((r) => r.field === field);
      if (row) {
        canonical[field] = {
          textId: row.id,
          text: row.text,
          current: original !== undefined && original.sourceSha256 === row.source_sha256,
        };
      }
    }
    const author = await authorRef(tx, t.topicId);
    const rights = await sql<{ action: string; role_code: string; reach: TopicRight['reach'] }>`
      select * from tema.topic_rights(${t.topicId}::uuid)`.execute(tx);
    const transitions = await tx
      .selectFrom('tema.stage_transitions as x')
      .innerJoin('tema.stages as s', 's.id', 'x.to_stage_id')
      .select(['x.revision', 'x.action', 's.code as to_stage', 'x.to_state', 'x.actor_role', 'x.created_at'])
      .where('x.topic_id', '=', t.topicId)
      .orderBy('x.revision')
      .execute();
    const decisions = await tx
      .selectFrom('tema.decisions')
      .select([
        'id',
        'topic_revision',
        'kind',
        'actor_role',
        'created_at',
        'rejection_reason_id',
        'comment_text_id',
      ])
      .where('topic_id', '=', t.topicId)
      .orderBy('topic_revision')
      .execute();
    const commentIds = decisions.map((d) => d.comment_text_id).filter((id): id is string => id !== null);
    const comments =
      commentIds.length === 0
        ? []
        : await tx
            .selectFrom('tema.content_texts')
            .select(['id', 'locale', 'text'])
            .where('id', 'in', commentIds)
            .execute();
    const commentOf = new Map(comments.map((c) => [c.id, c]));
    const escalation = t.openEscalationId
      ? await tx
          .selectFrom('tema.escalations')
          .select(['id', 'created_at', 'due_at'])
          .where('id', '=', t.openEscalationId)
          .executeTakeFirst()
      : undefined;
    const declarations = await tx
      .selectFrom('tema.conflict_declarations')
      .select(['id', 'topic_revision', 'has_conflict', 'relation'])
      .where('topic_id', '=', t.topicId)
      .where('user_id', '=', actor.userId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const meetings = await readMeetingMarksIn(tx, t.topicId);
    const own = declarations.find((d) => d.topic_revision === t.revision);
    const last = transitions.at(-1);
    const decisionRoles = openDecisionRoles(actor, t);
    const authorLocale = decisionRoles.length > 0 ? await topicAuthorLocale(tx, t.topicId) : null;
    return {
      topicId: t.topicId,
      publicId: t.publicId,
      submissionId: t.submissionId,
      companyId: t.companyId,
      businessLineId: t.businessLineId,
      departmentId: t.departmentId,
      curatorId: t.curatorId,
      routedAt: t.routedAt,
      confidentiality: t.confidentiality,
      stage: t.stage,
      state: t.state,
      escalation: escalation
        ? { escalationId: escalation.id, raisedAt: escalation.created_at, dueAt: escalation.due_at }
        : null,
      assessmentMode: t.assessmentMode,
      assessmentReason: t.assessmentReason,
      originalLanguage: t.originalLanguage,
      languageSource: t.languageSource,
      revision: t.revision,
      cardVersionId: t.cardVersionId,
      card: version.fields as Record<string, unknown>,
      texts: Object.fromEntries(texts.map((x) => [x.field, x.text])),
      canonical,
      author,
      reader,
      rights: rights.rows.map((r) => ({ action: r.action, roleCode: r.role_code, reach: r.reach })),
      decisionRoles,
      reroutingRequired: last?.revision === t.revision && last.action === 'resubmit_reroute',
      transitions: transitions.map((x) => ({
        revision: x.revision,
        action: x.action,
        toStage: x.to_stage,
        toState: x.to_state,
        actorRole: x.actor_role,
        createdAt: x.created_at,
      })),
      decisions: decisions.map((d) => {
        const c = d.comment_text_id ? commentOf.get(d.comment_text_id) : undefined;
        return {
          decisionId: d.id,
          revision: d.topic_revision,
          kind: d.kind,
          actorRole: d.actor_role,
          decidedAt: d.created_at,
          reasonId: d.rejection_reason_id,
          comment: c ? { textId: c.id, locale: c.locale, text: c.text } : null,
        };
      }),
      ownDeclaration: own
        ? {
            declarationId: own.id,
            revision: own.topic_revision,
            hasConflict: own.has_conflict,
            relation: own.relation as OwnDeclarationView['relation'],
          }
        : null,
      conflictDeclared: declarations.some((d) => d.has_conflict),
      meetings,
      authorLocale,
      createdAt: t.createdAt,
    };
  });
}

/** Who wrote the topic, for the roles that may know (topic.read_author_identity). */
export interface TopicAuthorIdentity {
  topicId: string;
  userId: string;
  /** The person's name as stored; null when row-level security does not show the person. */
  displayName: string | null;
  roleCode: 'external' | 'employee';
  companyId: string;
  /** How the actor reads it. */
  reader: TopicReader;
}

/**
 * The author-identity view (§B.4): the protocol office and the auditor role, up to their level, see who
 * wrote the topic. Records topic.author_viewed (subject: the topic; scope
 * author_identity:<company|subtree>) before the person is read. Errors: errors.not_found, ForbiddenError.
 */
export async function getTopicAuthorIdentity(
  db: Db,
  actor: Actor,
  topicId: string,
): Promise<TopicAuthorIdentity> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await readTopicRow(tx, topicId);
    if (!t) throw new DomainError('errors.not_found');
    const reader = staffReader(actor, t, 'topic.read_author_identity');
    await recordView(
      tx,
      'topic.author_viewed',
      { companyId: t.companyId, id: t.topicId, actorRole: reader.role, requestId: actor.requestId },
      reader.reach,
    );
    const ref = await authorRef(tx, t.topicId);
    // The author's ID is read only here, after the read event (topic-row.ts).
    const authorId = await readTopicAuthorId(tx, t.topicId);
    if (!authorId) throw new DomainError('errors.not_found');
    const person = await tx
      .selectFrom('tema.users')
      .select(['id', 'display_name'])
      .where('id', '=', authorId)
      .executeTakeFirst();
    return {
      topicId: t.topicId,
      userId: authorId,
      displayName: person?.display_name ?? null,
      roleCode: ref.roleCode,
      companyId: ref.companyId,
      reader,
    };
  });
}
