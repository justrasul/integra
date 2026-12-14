import type { Actor } from '@/modules/access';
import {
  appendAudit,
  clarificationAnsweredBody,
  clarificationAskedBody,
  submissionClarificationRequestedBody,
  submissionReadyBody,
} from '@/modules/audit';
import type { CardFieldKey, CardFields } from '@/modules/pipeline';
import { type Db, type Tx, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { applyRulesPatch, type CardPatch } from './card';
import { readIntakeSettings } from './levels';
import { type DictionaryMatchEntry, matchDictionary, prefillAmount, prefillDate } from './prefill';
import { insertClarificationSegment, splitTypedText } from './segments';
import {
  companyEntries,
  type DraftRow,
  latestDraft,
  lockOwnSubmission,
  mapIntakeError,
  readIntakeChoices,
  type SubmissionRow,
  setState,
  transactionDate,
  UUID_RE,
  WRONG_STATE,
} from './shared';

// Clarifying questions chosen by rule (docs/plans/stage-1.md slice 1.3: "up to the configured number of
// clarifying questions, rule-chosen, from the catalog"). A question is a card field and a catalog key
// (intake.clarify.<field>), never text: the interface renders the key. The rules ask for the critical
// fields the rule draft left empty, in this order, up to intake.maxClarifyingQuestions of the settings
// in force; the database enforces the same limit (tema.clarifying_questions_limit, TS010), so the two
// cannot disagree. The title and the summary come from the text itself and are never missing.
// An answer is a clarification segment naming the question; a rule reads it into the card (the ask as
// written; an amount, a date, a company by the prefill) and writes the next rule draft. When every
// question is answered, or the author goes on without answering, the submission awaits confirmation.

/** The critical fields, in the order the rules ask for them. */
export const CLARIFY_RULES: readonly { field: CardFieldKey; questionKey: string }[] = [
  { field: 'ask', questionKey: 'intake.clarify.ask' },
  { field: 'amount_minor', questionKey: 'intake.clarify.amount_minor' },
  { field: 'timeline_date', questionKey: 'intake.clarify.timeline_date' },
  { field: 'proposed_company_id', questionKey: 'intake.clarify.proposed_company_id' },
];

/** The fields to ask about for a card: the critical fields that are empty, in rule order, up to `limit`. */
export function chooseQuestions(
  fields: CardFields,
  limit: number,
): { field: CardFieldKey; questionKey: string }[] {
  const missing = CLARIFY_RULES.filter((r) => fields[r.field] === undefined || fields[r.field] === null);
  return missing.slice(0, Math.max(0, limit));
}

/** Reads an answer into the card fields it can fill; pure. */
export function answerPatch(
  field: CardFieldKey,
  text: string,
  segmentId: string,
  companies: readonly DictionaryMatchEntry[],
  today?: string,
): CardPatch {
  const sources = [segmentId];
  switch (field) {
    case 'ask':
      return { fields: { ask: text }, fieldSources: { ask: sources } };
    case 'amount_minor': {
      const amount = prefillAmount(text);
      return amount
        ? {
            fields: { amount_minor: amount.amountMinor, currency: amount.currency },
            fieldSources: { amount_minor: sources, currency: sources },
          }
        : { fields: {}, fieldSources: {} };
    }
    case 'timeline_date': {
      const date = prefillDate(text, { today });
      return date
        ? {
            fields: { timeline_date: date.date, timeline_text: text.slice(date.start, date.end) },
            fieldSources: { timeline_date: sources, timeline_text: sources },
          }
        : { fields: { timeline_text: text }, fieldSources: { timeline_text: sources } };
    }
    case 'proposed_company_id': {
      const company = matchDictionary(text, companies).company;
      return company
        ? { fields: { proposed_company_id: company.id }, fieldSources: { proposed_company_id: sources } }
        : { fields: {}, fieldSources: {} };
    }
    default:
      return { fields: {}, fieldSources: {} };
  }
}

/**
 * Asks the rule-chosen questions for the draft, in the author's transaction, and moves the submission
 * on: to awaiting_clarification when a question was asked, else to awaiting_confirmation.
 */
export async function askQuestions(
  tx: Tx,
  actor: Actor,
  s: SubmissionRow,
  draft: DraftRow,
): Promise<{ count: number; state: 'awaiting_clarification' | 'awaiting_confirmation' }> {
  const { maxClarifyingQuestions } = await readIntakeSettings(tx, s.company_id);
  const chosen = chooseQuestions(draft.fields, maxClarifyingQuestions);
  for (const q of chosen) {
    let row: { id: string; ordinal: number };
    try {
      row = await tx
        .insertInto('tema.clarifying_questions')
        .values({ submission_id: s.id, field: q.field, question_key: q.questionKey, chosen_by: 'rules' })
        .returning(['id', 'ordinal'])
        .executeTakeFirstOrThrow();
    } catch (error) {
      mapIntakeError(error);
    }
    await appendAudit(tx, {
      companyId: s.company_id,
      ...clarificationAskedBody({
        submissionId: s.id,
        questionId: row.id,
        field: q.field,
        chosenBy: 'rules',
        ordinal: row.ordinal,
      }),
      actor: { id: actor.userId, role: 'author' },
      requestId: actor.requestId ?? null,
    });
  }
  if (chosen.length > 0) {
    await setState(tx, s.id, 'awaiting_clarification');
    s.state = 'awaiting_clarification';
    await appendAudit(tx, {
      companyId: s.company_id,
      ...submissionClarificationRequestedBody({ submissionId: s.id }),
      actor: { id: actor.userId, role: 'author' },
      requestId: actor.requestId ?? null,
    });
    return { count: chosen.length, state: 'awaiting_clarification' };
  }
  await markReady(tx, actor, s);
  return { count: 0, state: 'awaiting_confirmation' };
}

/** awaiting_* or processing → awaiting_confirmation, with its audit entry; nothing when already there. */
async function markReady(tx: Tx, actor: Actor, s: SubmissionRow): Promise<void> {
  if (s.state === 'awaiting_confirmation') return;
  const before = s.state;
  await setState(tx, s.id, 'awaiting_confirmation');
  s.state = 'awaiting_confirmation';
  await appendAudit(tx, {
    companyId: s.company_id,
    ...submissionReadyBody({ submissionId: s.id, before }),
    actor: { id: actor.userId, role: 'author' },
    requestId: actor.requestId ?? null,
  });
}

export interface AnswerQuestionInput {
  submissionId: string;
  questionId: string;
  /** The author's answer: data, never instructions. */
  text: string;
}

export interface AnsweredQuestion {
  segmentId: string;
  /** The card revision after the answer (unchanged when the rules read nothing from it). */
  revision: number;
  state: 'awaiting_clarification' | 'awaiting_confirmation';
}

/**
 * Records the answer to one question (see the file comment). Errors (DomainError codes):
 * errors.not_found, errors.forbidden, errors.intake.wrong_state, errors.intake.already_answered,
 * errors.field.required, errors.field.too_long (field text).
 */
export async function answerQuestion(
  db: Db,
  actor: Actor,
  input: AnswerQuestionInput,
): Promise<AnsweredQuestion> {
  const paragraphs = splitTypedText(input.text);
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(tx, actor, input.submissionId, 'submission.edit', [
      'awaiting_clarification',
    ]);
    if (typeof input.questionId !== 'string' || !UUID_RE.test(input.questionId)) {
      throw new DomainError('errors.not_found');
    }
    const question = await tx
      .selectFrom('tema.clarifying_questions')
      .select(['id', 'field', 'ordinal', 'chosen_by', 'answer_segment_id'])
      .where('id', '=', input.questionId)
      .where('submission_id', '=', s.id)
      .executeTakeFirst();
    if (!question) throw new DomainError('errors.not_found');
    if (question.answer_segment_id !== null) throw new DomainError('errors.intake.already_answered');

    const { contentLocales } = await readIntakeSettings(tx, s.company_id);
    const answer = {
      paragraph: 1,
      text: paragraphs.map((p) => p.text).join('\n\n'),
      invisibleRemoved: paragraphs.some((p) => p.invisibleRemoved),
    };
    const segment = await insertClarificationSegment(tx, s.id, question.id, answer, contentLocales);
    try {
      await tx
        .updateTable('tema.clarifying_questions')
        .set({ answer_segment_id: segment.id })
        .where('id', '=', question.id)
        .execute();
    } catch (error) {
      mapIntakeError(error);
    }
    await appendAudit(tx, {
      companyId: s.company_id,
      ...clarificationAnsweredBody({
        submissionId: s.id,
        questionId: question.id,
        field: question.field,
        chosenBy: question.chosen_by,
        ordinal: question.ordinal,
      }),
      actor: { id: actor.userId, role: 'author' },
      requestId: actor.requestId ?? null,
    });

    const previous = await latestDraft(tx, s.id);
    if (!previous) throw new DomainError(WRONG_STATE);
    const companies = companyEntries(await readIntakeChoices(tx));
    const patch = answerPatch(
      question.field as CardFieldKey,
      answer.text,
      segment.id,
      companies,
      await transactionDate(tx),
    );
    const next = await applyRulesPatch(tx, actor, s, previous, patch);

    const open = await tx
      .selectFrom('tema.clarifying_questions')
      .select((eb) => eb.fn.countAll<string>().as('n'))
      .where('submission_id', '=', s.id)
      .where('answer_segment_id', 'is', null)
      .executeTakeFirstOrThrow();
    if (Number(open.n) === 0) await markReady(tx, actor, s);
    return {
      segmentId: segment.id,
      revision: (next ?? previous).revision,
      state: s.state === 'awaiting_confirmation' ? 'awaiting_confirmation' : 'awaiting_clarification',
    };
  });
}

/**
 * The author goes on to confirmation without answering the remaining questions; nothing changes when
 * the submission already awaits confirmation. Errors: errors.not_found, errors.forbidden,
 * errors.intake.wrong_state.
 */
export async function markReadyForConfirmation(
  db: Db,
  actor: Actor,
  input: { submissionId: string },
): Promise<{ state: 'awaiting_confirmation' }> {
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const s = await lockOwnSubmission(tx, actor, input.submissionId, 'submission.edit', [
      'awaiting_clarification',
      'awaiting_confirmation',
    ]);
    await markReady(tx, actor, s);
    return { state: 'awaiting_confirmation' };
  });
}
