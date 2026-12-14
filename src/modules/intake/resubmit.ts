import type { Actor } from '@/modules/access';
import {
  CARD_FIELD_KEYS,
  type CardFields,
  cardFieldsSchema,
  type Resubmitted,
  resubmitTopicIn,
  topicReadAccess,
} from '@/modules/pipeline';
import { type Db, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import type { JobQueue } from '@/platform/jobs';
import { writeDraft } from './card';
import { latestDraft, lockOwnSubmission } from './shared';

// Resubmission of a topic returned for rework (docs/plans/stage-1.md slice 1.4 "Resubmit"). The author
// edits the card of the returned topic and sends it again, in one transaction bound to the author:
//   1. the new latest card draft (origin author; audit card.edited on the submission company's chain):
//      the whole card as the author wants it, the level and the language of the original unchanged;
//      unchanged fields keep their sources. The confirmed submission itself is not changed: its proposed
//      company stays what was confirmed, and the topic's company follows the card version;
//   2. the pipeline's resubmission (tema.resubmit_topic, the card texts, audit topic.resubmitted, the
//      scoring job): a changed proposed company sends the topic back to the routing queue.
// No savepoints (the database's "written in this transaction" checks need the top-level transaction).

export interface ResubmitCardInput {
  topicId: string;
  /** The topic revision the author saw (the returned topic). */
  expectedRevision: number;
  /** The whole card as the author wants it (cardFieldsSchema). The level cannot change. */
  fields: unknown;
  jobs: JobQueue;
}

export interface ResubmittedCard extends Resubmitted {
  cardDraftId: string;
  draftRevision: number;
}

/**
 * Resubmits the author's returned topic with the edited card (see the file comment). Errors (DomainError
 * codes): errors.not_found (no such topic, or not the actor's), errors.resubmit.not_returned,
 * errors.conflict.stale_revision, errors.validation, errors.intake.level_fixed, errors.forbidden,
 * errors.consent.personal_data_required, errors.dictionary.reference_inactive (field proposed_company_id).
 */
export async function resubmitCard(db: Db, actor: Actor, input: ResubmitCardInput): Promise<ResubmittedCard> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const { facts } = await topicReadAccess(tx, actor, input.topicId);
    if (facts.authorId !== actor.userId) throw new DomainError('errors.not_found');
    if (facts.state !== 'returned') throw new DomainError('errors.resubmit.not_returned');
    if (facts.revision !== input.expectedRevision) throw new ConflictError();
    const s = await lockOwnSubmission(tx, actor, facts.submissionId, 'submission.edit', ['confirmed']);
    const previous = await latestDraft(tx, s.id);
    if (!previous) throw new Error('resubmitCard: a confirmed submission has a card draft');

    const parsed = cardFieldsSchema.safeParse(input.fields);
    if (!parsed.success) throw new DomainError('errors.validation');
    const fields: CardFields = { ...parsed.data };
    if (fields.confidentiality !== undefined && fields.confidentiality !== null) {
      if (fields.confidentiality !== s.confidentiality) throw new DomainError('errors.intake.level_fixed');
    }
    fields.confidentiality = s.confidentiality;

    const fieldSources: Record<string, string[]> = {};
    for (const key of CARD_FIELD_KEYS) {
      const sources = previous.field_sources[key];
      if (sources && (fields[key] ?? null) === (previous.fields[key] ?? null)) fieldSources[key] = sources;
    }
    const draft = await writeDraft(tx, actor, s, {
      origin: 'author',
      revision: previous.revision + 1,
      fields,
      fieldSources,
      language: previous.language,
      languageSource: previous.language_source,
      previous,
      syncProposedCompany: false,
    });
    const resubmitted = await resubmitTopicIn(tx, actor, {
      topicId: facts.topicId,
      expectedRevision: input.expectedRevision,
      draftFields: fields,
      jobs: input.jobs,
    });
    return { ...resubmitted, cardDraftId: draft.id, draftRevision: draft.revision };
  });
}
