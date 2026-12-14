import { type Actor, authorize } from '@/modules/access';
import { appendAudit, topicResubmittedBody } from '@/modules/audit';
import { writeCardOriginals } from '@/modules/content';
import type { Tx } from '@/platform/db';
import { sql } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { type JobQueue, singletonKeyFor } from '@/platform/jobs';
import { type CardFields, cardFieldsSchema, splitCardFields } from './card-fields';
import { mapTopicError } from './topic-errors';
import { authorResource, requireTopicRow } from './topic-row';

// Resubmission (docs/plans/stage-1.md slice 1.4 "Resubmit"; §B.2 `resubmit`, `resubmit_reroute`). The
// author of a topic returned for rework writes a new latest card draft (the intake module's resubmitCard,
// in the same transaction, before this) and resubmits:
// - tema.resubmit_topic locks the topic, checks the revision the author saw (TT025), the author's live
//   consent (TT019) and that the topic is returned (TT027), writes the next card version from the latest
//   draft's structured fields and moves the topic:
//   - the card's proposed company changed → `resubmit_reroute`: stage `scored`, the proposed company (or
//     the holding), no line, department, curator or routing time: the topic is back in the routing queue,
//     marked "Re-routing required" (TopicListRow.reroutingRequired); the scoring job proposes a routing
//     again (routing module, as the system);
//   - otherwise `resubmit`: the same stage, company, line and curator; no routing event.
// - The new version's card texts, in the topic's original language, in the same transaction (TX007, TT024).
// - Audit topic.resubmitted on the submission company's chain, role author.
// - A new assessment is asked for: scoring.score { topic_id, revision (the new one), trigger resubmission }.
// No savepoints: the "written in this transaction" checks compare xmin with the top-level transaction.

export interface ResubmitInput {
  topicId: string;
  /** The topic revision the author saw. */
  expectedRevision: number;
  /** The fields of the submission's latest card draft, written in this transaction just before. */
  draftFields: CardFields;
  jobs: JobQueue;
}

export interface Resubmitted {
  topicId: string;
  cardVersionId: string;
  cardVersion: number;
  /** `resubmit_reroute`: the company changed and the topic waits for routing again. */
  reroutingRequired: boolean;
  revision: number;
  companyId: string;
  toStage: string;
  /** The scoring job's key, or null when the same job was already waiting. */
  scoringJob: string | null;
}

/** Resubmits the author's returned topic in the caller's transaction (bound to the author). */
export async function resubmitTopicIn(tx: Tx, actor: Actor, input: ResubmitInput): Promise<Resubmitted> {
  const t = await requireTopicRow(tx, input.topicId);
  if (t.authorId !== actor.userId) throw new DomainError('errors.not_found');
  if (t.state !== 'returned') throw new DomainError('errors.resubmit.not_returned');
  authorize(actor, 'topic.resubmit', authorResource(t));
  if (t.revision !== input.expectedRevision) throw new ConflictError();
  const parsed = cardFieldsSchema.safeParse(input.draftFields);
  if (!parsed.success) throw new DomainError('errors.validation');
  const { texts } = splitCardFields(parsed.data);

  let row: {
    card_version_id: string;
    version: number;
    rerouting_required: boolean;
    revision: number;
    company_id: string;
    from_stage: string;
    to_stage: string;
  };
  try {
    const { rows } = await sql<typeof row>`
      select * from tema.resubmit_topic(${t.topicId}::uuid, ${t.revision}::int, null)`.execute(tx);
    row = rows[0] as typeof row;
  } catch (error) {
    mapTopicError(error, 'topic.resubmit');
  }
  await writeCardOriginals(tx, { cardVersionId: row.card_version_id, locale: t.originalLanguage, texts });

  await appendAudit(tx, {
    companyId: t.authorCompanyId,
    ...topicResubmittedBody({
      topicId: t.topicId,
      submissionId: t.submissionId,
      cardVersionId: row.card_version_id,
      cardVersion: row.version,
      reroutingRequired: row.rerouting_required,
      before: { stage: t.stage, state: 'returned', companyId: t.companyId, cardVersionId: t.cardVersionId },
      companyId: row.company_id,
      toStage: row.to_stage,
      revision: row.revision,
    }),
    actor: { id: actor.userId, role: 'author' },
    requestId: actor.requestId ?? null,
  });

  const payload = { topic_id: t.topicId, revision: row.revision, trigger: 'resubmission' as const };
  const scoringJob = await input.jobs.send('scoring.score', payload, {
    db: tx,
    singletonKey: singletonKeyFor('scoring.score', payload),
  });
  return {
    topicId: t.topicId,
    cardVersionId: row.card_version_id,
    cardVersion: row.version,
    reroutingRequired: row.rerouting_required,
    revision: row.revision,
    companyId: row.company_id,
    toStage: row.to_stage,
    scoringJob,
  };
}
