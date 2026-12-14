'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { parseCloseDsrForm, parseRefuseDsrForm } from '@/app/_lib/consent-form';
import { actionActor } from '@/app/_lib/session';
import { closeDsr } from '@/modules/access';
import { replyLanguage, writeDsrResponse } from '@/modules/content';
import { db } from '@/platform/db';

// Office → Requests: answer or refuse an open request. The access module authorises dsr.handle in the
// request's company, refuses one's own request and a closed one, and logs dsr.answered or dsr.refused in
// the same transaction as the status change. A refusal (slice 1.3) needs a reason from the rejection
// reasons dictionary and a reply the person reads; the reply is written by the content module in the same
// transaction (deps.writeResponse), so the access module does not import it.

export async function closeRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseCloseDsrForm(formData);
    // A refusal comes through refuseRequestAction with its reason and reply; without them the access
    // module refuses it (errors.dsr.refusal_needs_reason).
    await closeDsr(db(), actor, input);
    revalidatePath('/office/requests');
    revalidatePath(`/office/requests/${input.id}`);
    return okState(input.outcome === 'answered' ? 'office.requests.answered' : 'office.requests.refused');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'office.requests.close');
  }
}

/** Refuse an open request with a dictionary reason and a reply the person reads in Privacy. */
export async function refuseRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseRefuseDsrForm(formData);
    await closeDsr(
      db(),
      actor,
      {
        id: input.id,
        outcome: 'refused',
        reasonId: input.reasonId,
        responseText: input.responseText,
        // The reply's own language, never the interface's pseudo-locale (slice 1.3 review).
        locale: replyLanguage(input.responseText, await getLocale()),
      },
      { writeResponse: writeDsrResponse },
    );
    revalidatePath('/office/requests');
    revalidatePath(`/office/requests/${input.id}`);
    return okState('office.requests.refused');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'office.requests.refuse');
  }
}
