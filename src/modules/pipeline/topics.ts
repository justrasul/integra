import { appendAudit, topicRegisteredBody } from '@/modules/audit';
import { writeCardOriginals } from '@/modules/content';
import type { Tx } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { type JobQueue, singletonKeyFor } from '@/platform/jobs';
import type { ConfidentialityLevel, LanguageSource } from '@/platform/schema';
import { cardFieldsSchema, splitCardFields } from './card-fields';
import type { SystemStageCode } from './state-machine';

// Registering a topic (docs/plans/stage-1.md §B.1 "Topic", §B.2 `register`, §B.3). Confirmation is
// registration: the intake module's confirm step marks the submission `confirmed` and calls
// registerTopic in the same transaction, bound to the author (withActor). In that transaction:
//   1. the topic row (tema.topics_register sets the ID T-YYYY-NNNNNN, the author, the companies, the
//      level, stage `new`, state `active`, assessment `pending` and revision 1);
//   2. card version 1: the structured fields of the confirmed draft;
//   3. the register transition (revision 1);
//   4. the free text of the card as originals in tema.content_texts (content module), in the topic's
//      original language;
//   5. the audit entry topic.registered on the submission company's chain, role `author`;
//   6. the job scoring.score { topic_id, revision 1, trigger registration } in the outbox.
// The database refuses a confirmed submission without its topic and a topic revision without its
// transition at commit (TT017, TT008), so a half-registered topic cannot exist.

export interface RegisterTopicInput {
  submissionId: string;
  /** The draft the author confirmed: the submission's latest revision. */
  cardDraftId: string;
  /** The author; the transaction must be bound to the same user (withActor). */
  actor: { userId: string; requestId?: string };
  jobs: JobQueue;
}

export interface RegisteredTopic {
  topicId: string;
  /** T-YYYY-NNNNNN. */
  publicId: string;
  cardVersionId: string;
  submissionId: string;
  /** The submission company: the chain of the author's entries. */
  authorCompanyId: string;
  /** The proposed company, or the holding while unrouted (the queue's `unassigned` group). */
  companyId: string;
  confidentiality: ConfidentialityLevel;
  originalLanguage: string;
  languageSource: LanguageSource;
  stage: Extract<SystemStageCode, 'new'>;
  revision: 1;
  /** The scoring job's key, or null when the same job was already waiting. */
  scoringJob: string | null;
}

/** The scoring job's payload trigger at registration (src/platform/jobs.ts JOB_TRIGGERS). */
const REGISTRATION_TRIGGER = 'registration' as const;

function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined;
}

/**
 * Registers the topic of a confirmed submission, in the caller's transaction (see the file comment).
 * Errors: ConflictError (the draft is not the submission's latest revision), errors.not_found (no such
 * draft for this submission, or not readable by the actor), errors.field.required (field language: the
 * draft has no language of the original), errors.dictionary.reference_inactive (field
 * proposed_company_id: the proposed company was deactivated), errors.consent.personal_data_required (the
 * author's personal-data consent at the current wording is not live, TT019). Database refusals the caller
 * should not reach (a submission not confirmed, TT002; another person's, TT003; no text, TT022; a
 * language other than the draft's, TT021; a second card version, TT018) surface as the driver's error.
 */
export async function registerTopic(tx: Tx, input: RegisterTopicInput): Promise<RegisteredTopic> {
  const draft = await tx
    .selectFrom('tema.card_drafts')
    .select(['id', 'submission_id', 'revision', 'fields', 'language', 'language_source'])
    .where('id', '=', input.cardDraftId)
    .where('submission_id', '=', input.submissionId)
    .executeTakeFirst();
  if (!draft) throw new DomainError('errors.not_found');
  const latest = await tx
    .selectFrom('tema.card_drafts')
    .select((eb) => eb.fn.max('revision').as('revision'))
    .where('submission_id', '=', input.submissionId)
    .executeTakeFirst();
  if (Number(latest?.revision) !== draft.revision) throw new ConflictError();
  if (draft.language === null || draft.language_source === null) {
    throw new DomainError('errors.field.required', { field: 'language' });
  }
  const parsed = cardFieldsSchema.safeParse(draft.fields);
  if (!parsed.success) throw new Error('registerTopic: the stored draft does not match cardFieldsSchema');
  const { structured, texts } = splitCardFields(parsed.data);

  const cardVersionId = uuidv7();
  let topic: {
    id: string;
    public_id: string;
    company_id: string;
    author_company_id: string;
    confidentiality: ConfidentialityLevel;
    revision: number;
  };
  try {
    topic = await tx
      .insertInto('tema.topics')
      .values({
        submission_id: input.submissionId,
        original_language: draft.language,
        language_source: draft.language_source,
        card_version_id: cardVersionId,
      })
      .returning(['id', 'public_id', 'company_id', 'author_company_id', 'confidentiality', 'revision'])
      .executeTakeFirstOrThrow();
  } catch (error) {
    if (sqlState(error) === 'TT004') {
      throw new DomainError('errors.dictionary.reference_inactive', { field: 'proposed_company_id' });
    }
    // The author's personal-data consent ended before the registration (migration 20261214220000).
    if (sqlState(error) === 'TT019') throw new DomainError('errors.consent.personal_data_required');
    throw error;
  }

  await tx
    .insertInto('tema.topic_card_versions')
    .values({
      id: cardVersionId,
      topic_id: topic.id,
      card_draft_id: draft.id,
      fields: JSON.stringify(structured),
    })
    .execute();
  await tx
    .insertInto('tema.stage_transitions')
    .values({
      topic_id: topic.id,
      revision: 1,
      action: 'register',
      actor_id: input.actor.userId,
      actor_role: 'author',
    })
    .execute();
  await writeCardOriginals(tx, { cardVersionId, locale: draft.language, texts });

  await appendAudit(tx, {
    companyId: topic.author_company_id,
    ...topicRegisteredBody({
      topicId: topic.id,
      submissionId: input.submissionId,
      publicId: topic.public_id,
      cardVersionId,
      confidentiality: topic.confidentiality,
      revision: 1,
    }),
    actor: { id: input.actor.userId, role: 'author' },
    requestId: input.actor.requestId ?? null,
  });

  const payload = { topic_id: topic.id, revision: 1, trigger: REGISTRATION_TRIGGER };
  const scoringJob = await input.jobs.send('scoring.score', payload, {
    db: tx,
    singletonKey: singletonKeyFor('scoring.score', payload),
  });

  return {
    topicId: topic.id,
    publicId: topic.public_id,
    cardVersionId,
    submissionId: input.submissionId,
    authorCompanyId: topic.author_company_id,
    companyId: topic.company_id,
    confidentiality: topic.confidentiality,
    originalLanguage: draft.language,
    languageSource: draft.language_source,
    stage: 'new',
    revision: 1,
    scoringJob,
  };
}
