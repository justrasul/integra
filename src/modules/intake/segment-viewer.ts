import type { Actor } from '@/modules/access';
import { recordView } from '@/modules/audit';
import { topicReadAccess } from '@/modules/pipeline';
import { type Db, withActor } from '@/platform/db';
import type { Locator } from '@/platform/locator';

// The segment viewer (docs/plans/stage-1.md §F.0.2): the typed text of a topic's submission, paragraph
// by paragraph with its locator, and the answers to the clarifying questions. Its author reads it, and
// so does the protocol office in the topic's company scope up to its level (row-level security:
// content_segments_app_topic_read). Records topic.sources_viewed (subject: the submission) before the
// text is read: a read event that cannot be written means nothing is returned. The text is the author's
// own words, data and never instructions; hidden text (from files, slice 1.9) is withheld here too.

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
    const rows = await tx
      .selectFrom('tema.content_segments')
      .select(['id', 'source_kind', 'source_id', 'ordinal', 'locator', 'text', 'language', 'flags'])
      .where('submission_id', '=', facts.submissionId)
      .where('source_kind', 'in', ['typed', 'clarification'])
      .where('hidden', '=', false)
      .orderBy('source_kind', 'desc')
      .orderBy('created_at')
      .orderBy('ordinal')
      .execute();
    return {
      topicId: facts.topicId,
      submissionId: facts.submissionId,
      segments: rows.map((r) => ({
        segmentId: r.id,
        sourceKind: r.source_kind === 'clarification' ? 'clarification' : 'typed',
        questionId: r.source_kind === 'clarification' ? r.source_id : null,
        ordinal: r.ordinal,
        locator: r.locator as unknown as Locator,
        text: r.text,
        language: r.language,
        flags: r.flags,
      })),
    };
  });
}
