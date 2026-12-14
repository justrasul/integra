import { effectiveRoles, ForbiddenError } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { type Db, sql, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { type READ_VIEWS, readViewOf } from './read-views';

// A topic's log extract (docs/plans/stage-1.md slice 1.4 "Audit conventions"; §F.0.2 audit.log_viewed,
// view `log`). audit.topic_extract (20261214231200_topic_extract.sql) decides everything in one
// statement: who may see the topic (its author, or a staff reader of §B.4), which entries (the topic's
// and its submission's, across every chain that carries them; consent and rights-request entries only
// where the actor reads the rights register), whether the actor ID is shown (only to a holder of
// topic.read_log; everyone else gets the role, and curator IDs nulled), the per-chain verification
// status of the last verifier run, and the read event (scope log:<company|subtree|own>), written before
// the rows are returned. This loader records no second event. Entries carry IDs and codes only.

/** Whether the entry's chain was covered by the last verifier run, and how it ended. */
export type ChainStatus = 'verified' | 'failed' | 'not_verified';

export interface TopicLogEntry {
  entryId: string;
  companyId: string;
  seq: string;
  at: Date;
  action: string;
  version: number;
  /** Null unless the reader holds topic.read_log for the topic. */
  actorId: string | null;
  actorRole: string | null;
  subjectType: string | null;
  subjectId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  hash: string;
  chainStatus: ChainStatus;
  /** The time of the verifier run that covered the entry's chain; null when none did. */
  chainVerifiedAt: Date | null;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * The log extract of a topic, oldest first (see the file comment). Errors: errors.not_found (no such
 * topic, or not visible to the actor: TL002).
 */
export async function getTopicLogExtract(
  db: Db,
  actor: Pick<Actor, 'userId' | 'requestId'>,
  topicId: string,
): Promise<TopicLogEntry[]> {
  if (typeof topicId !== 'string' || !UUID_RE.test(topicId)) throw new DomainError('errors.not_found');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    try {
      const { rows } = await sql<{
        entry_id: string;
        company_id: string;
        seq: string;
        at: Date;
        action: string;
        entry_version: number;
        actor_id: string | null;
        actor_role: string | null;
        subject_type: string | null;
        subject_id: string | null;
        before: unknown;
        after: unknown;
        request_id: string | null;
        hash: string;
        chain_status: ChainStatus;
        chain_verified_at: Date | null;
      }>`select * from audit.topic_extract(${topicId}::uuid, ${actor.requestId ?? null})`.execute(tx);
      return rows.map((r) => ({
        entryId: String(r.entry_id),
        companyId: r.company_id,
        seq: String(r.seq),
        at: r.at,
        action: r.action,
        version: r.entry_version,
        actorId: r.actor_id,
        actorRole: r.actor_role,
        subjectType: r.subject_type,
        subjectId: r.subject_id,
        before: r.before,
        after: r.after,
        requestId: r.request_id,
        hash: r.hash,
        chainStatus: r.chain_status,
        chainVerifiedAt: r.chain_verified_at,
      }));
    } catch (error) {
      if ((error as { code?: unknown }).code === 'TL002') throw new DomainError('errors.not_found');
      throw error;
    }
  });
}

/** A read event about a topic or its submission, as the auditor role reads the reads lane. */
export interface TopicReadEvent {
  id: string;
  at: Date;
  /** The reader's user ID: the reads lane is the auditor role's (audit.read_events row-level security). */
  actorId: string;
  actorRole: string | null;
  subjectType: string;
  subjectId: string;
  scope: string | null;
  /** The registry view the event names (READ_VIEWS key), or null for none. */
  view: keyof typeof READ_VIEWS | null;
}

/** The most read events listTopicReadEvents returns; the screen says when there are more. */
export const TOPIC_READ_EVENTS_LIMIT = 500;

/** The newest read events of a topic, and whether older ones were left out. */
export interface TopicReadEvents {
  events: TopicReadEvent[];
  /** More than TOPIC_READ_EVENTS_LIMIT events exist: the oldest are not in `events`. */
  truncated: boolean;
}

/**
 * The reads lane of a topic for the auditor role (slice 1.4, demo step 9): the read events whose subject
 * is the topic or its submission, newest first, at most TOPIC_READ_EVENTS_LIMIT of them; `truncated`
 * says whether older ones exist (one more row is fetched to know; slice 1.4 review fix). Row-level security returns only the companies where the
 * actor holds the auditor role (read_events_app_read); the policy check here refuses anyone without an
 * auditor role with a second factor. The screen calls it after the log extract, which records the
 * audit.log_viewed event of the page. Errors: errors.not_found, ForbiddenError.
 */
export async function listTopicReadEvents(db: Db, actor: Actor, topicId: string): Promise<TopicReadEvents> {
  if (typeof topicId !== 'string' || !UUID_RE.test(topicId)) throw new DomainError('errors.not_found');
  if (!effectiveRoles(actor).some((r) => r.role === 'auditor')) throw new ForbiddenError('audit.read');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const topic = await tx
      .selectFrom('tema.topics')
      .select(['id', 'submission_id'])
      .where('id', '=', topicId)
      .executeTakeFirst();
    if (!topic) throw new DomainError('errors.not_found');
    const rows = await tx
      .selectFrom('audit.read_events')
      .select(['id', 'at', 'actor_id', 'actor_role', 'subject_type', 'subject_id', 'scope'])
      .where((eb) =>
        eb.or([
          eb.and([eb('subject_type', '=', 'topic'), eb('subject_id', '=', topic.id)]),
          eb.and([eb('subject_type', '=', 'submission'), eb('subject_id', '=', topic.submission_id)]),
        ]),
      )
      .orderBy('id', 'desc')
      .limit(TOPIC_READ_EVENTS_LIMIT + 1)
      .execute();
    const truncated = rows.length > TOPIC_READ_EVENTS_LIMIT;
    const events = rows.slice(0, TOPIC_READ_EVENTS_LIMIT).map((r) => ({
      id: String(r.id),
      at: r.at,
      actorId: r.actor_id,
      actorRole: r.actor_role,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      scope: r.scope,
      view: readViewOf(r.subject_type, r.scope),
    }));
    return { events, truncated };
  });
}
