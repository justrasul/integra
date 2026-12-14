import { type Actor, actingRole, authorize, ForbiddenError } from '@/modules/access';
import { appendAudit, meetingMarkedBody } from '@/modules/audit';
import { getEffectiveSettings } from '@/modules/config';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import type { DeciderRole } from '@/platform/schema';
import { isIsoDate, localDateIn } from '@/platform/work-calendar';
import { requireTopicRow, sqlState, staffResource } from './topic-row';

// "Meeting held" (docs/plans/stage-1.md slice 1.5; §B.1 tema.meeting_marks, §C.2 topic.mark_meeting,
// §F.0.1 topic.meeting_marked). A curator or the top executive records that a meeting on the topic was
// held on a date: a fact about the topic, not a move. The topic keeps its stage, state and revision; the
// Today screen reads the newest mark as activity (the "no update" overlay of analytics/overdue.ts).
//
// The mark is bound to the revision the person saw (a stale form is refused) and made in the actor's own
// name, in the role the policy allows (a curator on a topic they read as curator, the top executive on
// any topic they read); the date is a local date in the holding's time zone, not after today and not
// before the topic was registered. Audit topic.meeting_marked on the topic's current company chain, in
// the same transaction (tema.funnel_audit_written refuses the commit without it, TJ001). Staff read the
// marks with the role that made them, never the person (marked_by is not readable by tema_app).

export interface MarkMeetingInput {
  topicId: string;
  /** The topic revision the form showed: the mark is bound to it. */
  expectedRevision: number;
  /** The local date of the meeting, YYYY-MM-DD. */
  heldOn: string;
}

export interface MeetingMarkResult {
  markId: string;
  topicId: string;
  topicRevision: number;
  heldOn: string;
  /** The role in which the mark was made. */
  role: DeciderRole;
}

/** A mark as staff read it: the role that marked, never the person. */
export interface MeetingMarkView {
  markId: string;
  topicRevision: number;
  /** YYYY-MM-DD. */
  heldOn: string;
  role: DeciderRole;
  markedAt: Date;
}

/** The marks of a topic the actor sees, newest first (in the actor's transaction). Internal. */
export async function readMeetingMarksIn(tx: Tx, topicId: string): Promise<MeetingMarkView[]> {
  const rows = await tx
    .selectFrom('tema.meeting_marks')
    .select(['id', 'topic_revision', sql<string>`held_on::text`.as('held_on'), 'actor_role', 'created_at'])
    .where('topic_id', '=', topicId)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .execute();
  return rows.map((r) => ({
    markId: r.id,
    topicRevision: r.topic_revision,
    heldOn: r.held_on,
    role: r.actor_role,
    markedAt: r.created_at,
  }));
}

/**
 * Marks that a meeting on the topic was held (see the file comment). Errors: errors.validation (not a
 * date), errors.not_found, errors.conflict.stale_revision, ForbiddenError (topic.mark_meeting),
 * errors.meeting.held_on_out_of_range (after today or before the registration day, local dates).
 */
export async function markMeeting(db: Db, actor: Actor, input: MarkMeetingInput): Promise<MeetingMarkResult> {
  if (!isIsoDate(input.heldOn) || !Number.isInteger(input.expectedRevision)) {
    throw new DomainError('errors.validation');
  }
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const t = await requireTopicRow(tx, input.topicId);
    const resource = staffResource(t);
    const role = actingRole(actor, 'topic.mark_meeting', resource);
    if (!role) authorize(actor, 'topic.mark_meeting', resource);
    if (!role || (role.role !== 'curator' && role.role !== 'top_executive')) {
      throw new ForbiddenError('topic.mark_meeting');
    }
    if (t.revision !== input.expectedRevision) throw new ConflictError();
    const { timeZone } = (await getEffectiveSettings(tx)).content;
    if (
      input.heldOn > localDateIn(new Date(), timeZone) ||
      input.heldOn < localDateIn(t.createdAt, timeZone)
    ) {
      throw new DomainError('errors.meeting.held_on_out_of_range');
    }
    const markId = uuidv7();
    try {
      await tx
        .insertInto('tema.meeting_marks')
        .values({
          id: markId,
          topic_id: t.topicId,
          topic_revision: t.revision,
          held_on: input.heldOn,
          marked_by: actor.userId,
          actor_role: role.role,
        })
        .execute();
    } catch (error) {
      switch (sqlState(error)) {
        case 'TM002':
          throw new ConflictError();
        case 'TM003':
          throw new ForbiddenError('topic.mark_meeting');
        case 'TM004':
          throw new DomainError('errors.meeting.held_on_out_of_range');
        default:
          throw error;
      }
    }
    await appendAudit(tx, {
      companyId: t.companyId,
      ...meetingMarkedBody({
        markId,
        topicId: t.topicId,
        submissionId: t.submissionId,
        topicRevision: t.revision,
        heldOn: input.heldOn,
      }),
      actor: { id: actor.userId, role: role.role },
      requestId: actor.requestId ?? null,
    });
    return { markId, topicId: t.topicId, topicRevision: t.revision, heldOn: input.heldOn, role: role.role };
  });
}
