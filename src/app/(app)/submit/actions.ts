'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import {
  parseAnswerForm,
  parseCardForm,
  parseConfirmForm,
  parseLanguageForm,
  parseStartForm,
  parseSubmissionForm,
  parseTextForm,
} from '@/app/_lib/intake-form';
import { actionActor } from '@/app/_lib/session';
import { currencyMinorDigits } from '@/modules/i18n';
import {
  answerQuestion,
  confirmSubmission,
  createSubmission,
  editCard,
  getOwnSubmission,
  markReadyForConfirmation,
  submitTypedText,
} from '@/modules/intake';
import { db } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { OutboxJobQueue } from '@/platform/jobs';

// The submission steps (slice 1.3). Every step goes through the intake module, which authorises the
// author, checks the step against the submission's state and writes the change and its audit entry in
// one transaction (submission.created, submission.text_added, card.drafted, clarification.*,
// card.edited, submission.ready_for_confirmation, topic.registered). Input is parsed with Zod first
// (src/app/_lib/intake-form.ts). The typed text is data, never instructions: it is passed on as typed and
// never logged. No step calls a model: the card is drafted by rules and the topic ends "Not AI-assessed".

const stepPath = (submissionId: string) => `/submit/${submissionId}`;

/** Step "level": create the submission, then continue on its own page. */
export async function startSubmissionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let submissionId: string;
  try {
    const actor = await actionActor();
    const input = parseStartForm(formData);
    const created = await createSubmission(db(), actor, { ...input, inputLocale: await getLocale() });
    submissionId = created.submissionId;
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.start');
  }
  redirect(stepPath(submissionId));
}

/** Step "text": store the typed proposal; the rules draft the card and choose the questions. */
export async function submitTextAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let submissionId: string;
  try {
    const actor = await actionActor();
    const input = parseTextForm(formData);
    await submitTypedText(db(), actor, input);
    submissionId = input.submissionId;
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.text');
  }
  revalidatePath(stepPath(submissionId));
  redirect(stepPath(submissionId));
}

/** A clarifying question's answer. */
export async function answerQuestionAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseAnswerForm(formData);
    await answerQuestion(db(), actor, input);
    revalidatePath(stepPath(input.submissionId));
    return okState('intake.questions.saved');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.answer');
  }
}

/** "Go on without answering": the remaining questions stay open; the card can be confirmed. */
export async function skipQuestionsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseSubmissionForm(formData);
    await markReadyForConfirmation(db(), actor, input);
    revalidatePath(stepPath(input.submissionId));
    return { status: 'idle' };
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.skip');
  }
}

/**
 * The language chip: the author's language for the original. The card's fields are sent back as stored,
 * so only the language changes (stored with language_source 'author' when it differs).
 */
export async function setLanguageAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseLanguageForm(formData);
    const own = await getOwnSubmission(db(), actor, input.submissionId);
    if (!own.card) throw new DomainError('errors.intake.wrong_state');
    await editCard(db(), actor, {
      submissionId: input.submissionId,
      expectedRevision: input.expectedRevision,
      fields: own.card.fields,
      language: input.language,
    });
    revalidatePath(stepPath(input.submissionId));
    return okState('intake.language.saved');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.language');
  }
}

/** The card's edit form: the whole card as the author wants it; the level and the language are kept. */
export async function editCardAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseCardForm(formData, currencyMinorDigits);
    const own = await getOwnSubmission(db(), actor, input.submissionId);
    if (!own.card) throw new DomainError('errors.intake.wrong_state');
    const confidentiality = own.card.fields.confidentiality;
    await editCard(db(), actor, {
      submissionId: input.submissionId,
      expectedRevision: input.expectedRevision,
      fields: confidentiality === undefined ? input.fields : { ...input.fields, confidentiality },
      language: own.card.language,
    });
    revalidatePath(stepPath(input.submissionId));
    return okState('intake.card.saved');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.card');
  }
}

/**
 * Confirmation: the topic is registered and its scoring job queued in the same transaction (the job
 * outbox); the author continues on the topic's page in the cabinet.
 */
export async function confirmAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let publicId: string;
  try {
    const actor = await actionActor();
    const input = parseConfirmForm(formData);
    const topic = await confirmSubmission(db(), actor, { ...input, jobs: new OutboxJobQueue() });
    publicId = topic.publicId;
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'submit.confirm');
  }
  revalidatePath('/cabinet');
  redirect(`/cabinet/${encodeURIComponent(publicId)}?registered=1`);
}
