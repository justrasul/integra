import { type Actor, effectiveRoles, ForbiddenError } from '@/modules/access';
import { recordView } from '@/modules/audit';
import { readOriginalsOf } from '@/modules/content';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import type { AssessmentMode, ConfidentialityLevel, DeciderRole, TopicState } from '@/platform/schema';
import { openDecisionRoles } from './staff-view';
import { readTopicRow, type TopicRow } from './topic-row';

// The decision queue of slice 1.4 (docs/plans/stage-1.md slice 1.4, demo step 7; the dashboard's
// "Waiting for you" is slice 1.5): the routed topics on which the state machine leaves the actor a
// decision now, as a curator (assigned, or in the line the membership covers) or as the top executive
// (an open escalation). Escalated topics come first, by due time and then by the time they were raised;
// the rest by routing time, oldest first. Never by score. Records decision.queue_viewed (subject: the
// company of each decider membership; scope list:subtree) before the rows are read. Codes, IDs and the
// author's own words only.

export interface DecisionQueueRow {
  topicId: string;
  publicId: string;
  companyId: string;
  confidentiality: ConfidentialityLevel;
  /** Stage code (a system stage). */
  stage: string;
  state: TopicState;
  /** The decider roles in which a decision is open to the actor now. */
  roles: DeciderRole[];
  escalation: { raisedAt: Date; dueAt: Date | null } | null;
  assessmentMode: AssessmentMode;
  originalLanguage: string;
  /** The card title in the original language (the author's words), or null. */
  title: string | null;
  routedAt: Date | null;
}

const DECIDER_ROLES: readonly DeciderRole[] = ['curator', 'top_executive'];

/** The companies of the actor's decider memberships (curator, top executive) with a second factor. */
export function decisionQueueCompanies(actor: Actor): string[] {
  return [
    ...new Set(
      effectiveRoles(actor)
        .filter((r) => (DECIDER_ROLES as readonly string[]).includes(r.role))
        .map((r) => r.companyId),
    ),
  ];
}

async function candidateIds(tx: Tx, actorId: string): Promise<string[]> {
  const { rows } = await sql<{ id: string }>`
    select t.id from tema.topics t
     where t.routed_at is not null and t.state = 'active' and t.author_id <> ${actorId}::uuid
       and exists (select 1 from tema.topic_rights(t.id) r where r.action = 'topic.decide')`.execute(tx);
  return rows.map((r) => r.id);
}

type Open = { row: TopicRow; roles: DeciderRole[]; dueAt: Date | null; raisedAt: Date | null };

const cmp = (x: number, y: number) => (x < y ? -1 : x > y ? 1 : 0);
const time = (d: Date | null) => (d ? d.getTime() : Number.POSITIVE_INFINITY);

/** Escalated first (due time, then raised time; no due time last), then routing time; IDs break ties. */
function byUrgency(a: Open, b: Open): number {
  const ea = a.row.openEscalationId !== null;
  const eb = b.row.openEscalationId !== null;
  if (ea !== eb) return ea ? -1 : 1;
  const order = ea
    ? cmp(time(a.dueAt), time(b.dueAt)) || cmp(time(a.raisedAt), time(b.raisedAt))
    : cmp(time(a.row.routedAt), time(b.row.routedAt));
  return order || (a.row.topicId < b.row.topicId ? -1 : 1);
}

/**
 * The card titles of card versions (the original language, the author's words), by card version ID, in
 * the actor's transaction: row-level security returns only the cards the actor reads. For list views of
 * other modules (the Today screen, the registry), which never read content texts themselves.
 */
export async function cardTitlesIn(tx: Tx, cardVersionIds: readonly string[]): Promise<Map<string, string>> {
  if (cardVersionIds.length === 0) return new Map();
  const titles = await readOriginalsOf(tx, {
    ownerType: 'card',
    ownerIds: [...new Set(cardVersionIds)],
    fields: ['title'],
  });
  return new Map(titles.map((x) => [x.ownerId, x.text]));
}

/**
 * The decision-queue rows of the given topics, in the actor's transaction (the read event is the
 * caller's): each topic the actor sees on which the state machine leaves them a decision now in one of
 * `roles` (default: curator and top executive), most urgent first (see byUrgency). Topics that are not
 * visible, or on which no such decision is open, are left out. The decision queue of slice 1.4 and the
 * Today screen's "Waiting for you" (slice 1.5, top executive only) both build their rows here.
 */
export async function decisionQueueRowsIn(
  tx: Tx,
  actor: Actor,
  topicIds: readonly string[],
  options: { roles?: readonly DeciderRole[] } = {},
): Promise<DecisionQueueRow[]> {
  const wanted = options.roles ?? DECIDER_ROLES;
  const open: Open[] = [];
  for (const id of new Set(topicIds)) {
    const row = await readTopicRow(tx, id);
    if (!row || row.authorId === actor.userId) continue;
    const roles = openDecisionRoles(actor, row).filter((r) => wanted.includes(r));
    if (roles.length === 0) continue;
    const escalation = row.openEscalationId
      ? await tx
          .selectFrom('tema.escalations')
          .select(['created_at', 'due_at'])
          .where('id', '=', row.openEscalationId)
          .executeTakeFirst()
      : undefined;
    open.push({ row, roles, dueAt: escalation?.due_at ?? null, raisedAt: escalation?.created_at ?? null });
  }
  open.sort(byUrgency);
  const titleOf = await cardTitlesIn(
    tx,
    open.map((o) => o.row.cardVersionId),
  );
  return open.map(({ row, roles, dueAt, raisedAt }) => ({
    topicId: row.topicId,
    publicId: row.publicId,
    companyId: row.companyId,
    confidentiality: row.confidentiality,
    stage: row.stage,
    state: row.state,
    roles,
    escalation: row.openEscalationId && raisedAt ? { raisedAt, dueAt } : null,
    assessmentMode: row.assessmentMode,
    originalLanguage: row.originalLanguage,
    title: titleOf.get(row.cardVersionId) ?? null,
    routedAt: row.routedAt,
  }));
}

/**
 * The actor's decision queue (see the file comment). Errors: ForbiddenError (no curator or top-executive
 * role, or none with a second factor).
 */
export async function listDecisionQueue(db: Db, actor: Actor): Promise<DecisionQueueRow[]> {
  const deciders = effectiveRoles(actor).filter((r) => (DECIDER_ROLES as readonly string[]).includes(r.role));
  if (deciders.length === 0) {
    const withoutSecondFactor =
      !actor.twoFactorEnabled &&
      actor.roles.some((r) => (DECIDER_ROLES as readonly string[]).includes(r.role));
    throw new ForbiddenError('topic.decide', withoutSecondFactor ? 'two_factor_required' : 'not_permitted');
  }
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const seen = new Set<string>();
    for (const role of deciders) {
      if (seen.has(role.companyId)) continue;
      seen.add(role.companyId);
      await recordView(
        tx,
        'decision.queue_viewed',
        { companyId: role.companyId, id: role.companyId, actorRole: role.role, requestId: actor.requestId },
        'subtree',
      );
    }
    return decisionQueueRowsIn(tx, actor, await candidateIds(tx, actor.userId));
  });
}

/**
 * The topic ID of a public ID (T-YYYY-NNNNNN) as the actor's row-level security sees it, or null when
 * there is no such topic or the actor does not see it. Reads no content and records nothing: the
 * screen then calls a loader that authorises and records its read event.
 */
export async function topicIdOfPublicId(db: Db, actor: Actor, publicId: string): Promise<string | null> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const row = await tx
      .selectFrom('tema.topics')
      .select('id')
      .where('public_id', '=', publicId)
      .executeTakeFirst();
    return row?.id ?? null;
  });
}
