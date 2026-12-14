'use server';

import { revalidatePath } from 'next/cache';
import { redirect, unstable_rethrow } from 'next/navigation';
import { z } from 'zod';
import { errorState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { parseCardForm } from '@/app/_lib/intake-form';
import { actionActor } from '@/app/_lib/session';
import { currencyMinorDigits } from '@/modules/i18n';
import { resubmitCard } from '@/modules/intake';
import { db } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { OutboxJobQueue } from '@/platform/jobs';

// Cabinet → a returned topic (slice 1.4): the author edits the card and sends it again. The intake
// module writes the new card draft and the pipeline's resubmission in one transaction (card.edited,
// topic.resubmitted, the scoring job in the outbox); a changed company sends the topic back to the
// routing queue. The form is the card form of the submission, with the topic's ID beside it.

/** Resubmit the author's returned topic with the edited card. */
export async function resubmitAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  let publicId: string;
  try {
    const actor = await actionActor();
    const topicId = formData.get('topicId');
    const id = formData.get('publicId');
    if (typeof topicId !== 'string' || !z.uuid().safeParse(topicId).success)
      throw new DomainError('errors.not_found');
    if (typeof id !== 'string' || !/^T-\d{4}-\d{6}$/.test(id)) throw new DomainError('errors.not_found');
    const input = parseCardForm(formData, currencyMinorDigits);
    await resubmitCard(db(), actor, {
      topicId,
      expectedRevision: input.expectedRevision,
      fields: input.fields,
      jobs: new OutboxJobQueue(),
    });
    publicId = id;
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'cabinet.resubmit');
  }
  revalidatePath('/cabinet');
  redirect(`/cabinet/${encodeURIComponent(publicId)}?resubmitted=1`);
}
