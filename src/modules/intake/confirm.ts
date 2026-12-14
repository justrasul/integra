import type { Actor } from '@/modules/access';
import { type RegisteredTopic, registerTopic } from '@/modules/pipeline';
import { type Db, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import type { JobQueue } from '@/platform/jobs';
import { latestDraft, lockOwnSubmission, setState } from './shared';

// Confirmation is registration (docs/plans/stage-1.md §B.1 "Topic", §B.2 `register`): in one transaction
// bound to the author, the submission becomes `confirmed` and the pipeline registers its topic from the
// draft the author confirmed (the latest revision): the topic ID T-YYYY-NNNNNN, card version 1, the
// register transition, the card's free text as originals, the audit entry topic.registered and the job
// scoring.score. The scoring job of this slice records "Not AI-assessed" (topic.assessed, the system).

export interface ConfirmSubmissionInput {
  submissionId: string;
  /** The card revision the author saw and confirmed: a newer one in between is a conflict. */
  expectedRevision: number;
  jobs: JobQueue;
}

/**
 * Confirms the author's submission and registers its topic (see the file comment). Errors (DomainError
 * codes): errors.not_found, errors.forbidden, errors.intake.wrong_state (not awaiting confirmation),
 * errors.conflict.stale_revision, errors.field.required (field language: the card has no language of
 * the original), errors.dictionary.reference_inactive (field proposed_company_id).
 */
export async function confirmSubmission(
  db: Db,
  actor: Actor,
  input: ConfirmSubmissionInput,
): Promise<RegisteredTopic> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(tx, actor, input.submissionId, 'submission.confirm', [
      'awaiting_confirmation',
    ]);
    const draft = await latestDraft(tx, s.id);
    if (!draft || draft.revision !== input.expectedRevision) throw new ConflictError();
    if (draft.language === null) throw new DomainError('errors.field.required', { field: 'language' });
    await setState(tx, s.id, 'confirmed');
    return registerTopic(tx, {
      submissionId: s.id,
      cardDraftId: draft.id,
      actor: { userId: actor.userId, requestId: actor.requestId },
      jobs: input.jobs,
    });
  });
}
