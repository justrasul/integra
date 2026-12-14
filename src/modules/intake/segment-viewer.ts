import type { Actor } from '@/modules/access';
import { recordView } from '@/modules/audit';
import { topicReadAccess } from '@/modules/pipeline';
import { type Db, type Tx, withActor } from '@/platform/db';
import type { Locator } from '@/platform/locator';
import { lockOwnSubmission, OPEN_STATES } from './shared';

// The segment viewer (docs/plans/stage-1.md §F.0.2): the typed text of a topic's submission, paragraph
// by paragraph with its locator, and the answers to the clarifying questions. Its author reads it, and
// so does the protocol office in the topic's company scope up to its level (row-level security:
// content_segments_app_topic_read). Records topic.sources_viewed (subject: the submission) before the
// text is read: a read event that cannot be written means nothing is returned. The text is the author's
// own words, data and never instructions; hidden text (from files, slice 1.9) is withheld here too.
//
// Slice 1.4: every staff reader of the topic (topicReadAccess, tema.topic_visible_to_actor) reads its
// sources too, and the card review before confirmation gets its own disclosure (getSubmissionSources:
// the author only, read event submission.sources_viewed, scope card_review:own, subject the submission).

export interface SourceSegmentView {
  segmentId: string;
  sourceKind: 'typed' | 'clarification';
  /** The question an answer belongs to; null for typed text. */
  questionId: string | null;
  ordinal: number;
  locator: Locator;
  text: string;
  /** The language detected in the segment, or null. */
  language: string | null;
  /** Codes such as invisible_chars_removed. */
  flags: string[];
}

export interface TopicSources {
  topicId: string;
  submissionId: string;
  segments: SourceSegmentView[];
}

/** The visible typed segments and clarification answers of a submission, in reading order. */
async function readSegments(tx: Tx, submissionId: string): Promise<SourceSegmentView[]> {
  const rows = await tx
    .selectFrom('tema.content_segments')
    .select(['id', 'source_kind', 'source_id', 'ordinal', 'locator', 'text', 'language', 'flags'])
    .where('submission_id', '=', submissionId)
    .where('source_kind', 'in', ['typed', 'clarification'])
    .where('hidden', '=', false)
    .orderBy('source_kind', 'desc')
    .orderBy('created_at')
    .orderBy('ordinal')
    .execute();
  return rows.map((r) => ({
    segmentId: r.id,
    sourceKind: r.source_kind === 'clarification' ? 'clarification' : 'typed',
    questionId: r.source_kind === 'clarification' ? r.source_id : null,
    ordinal: r.ordinal,
    locator: r.locator as unknown as Locator,
    text: r.text,
    language: r.language,
    flags: r.flags,
  }));
}

/**
 * The sources of a topic (see the file comment). Errors: errors.not_found, ForbiddenError.
 */
export async function getTopicSources(db: Db, actor: Actor, topicId: string): Promise<TopicSources> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const { facts, reader } = await topicReadAccess(tx, actor, topicId);
    await recordView(
      tx,
      'topic.sources_viewed',
      {
        companyId: reader.companyId,
        id: facts.submissionId,
        actorRole: reader.role,
        requestId: actor.requestId,
      },
      reader.reach,
    );
    return {
      topicId: facts.topicId,
      submissionId: facts.submissionId,
      segments: await readSegments(tx, facts.submissionId),
    };
  });
}

export interface SubmissionSources {
  submissionId: string;
  segments: SourceSegmentView[];
}

/**
 * The sources on the card review, before the submission is confirmed (see the file comment): the author
 * reads the typed text and the answers behind each prefilled field. Records submission.sources_viewed
 * (scope card_review:own, the submission company) before the text is read. Errors: errors.not_found
 * (no such submission, or another person's), errors.forbidden, errors.intake.wrong_state (not open).
 */
export async function getSubmissionSources(
  db: Db,
  actor: Actor,
  submissionId: string,
): Promise<SubmissionSources> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(tx, actor, submissionId, 'submission.read', OPEN_STATES, false);
    await recordView(
      tx,
      'submission.sources_viewed',
      { companyId: s.company_id, id: s.id, actorRole: 'author', requestId: actor.requestId },
      'own',
    );
    return { submissionId: s.id, segments: await readSegments(tx, s.id) };
  });
}
