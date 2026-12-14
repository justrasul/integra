'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { parseCloseDsrForm } from '@/app/_lib/consent-form';
import { actionActor } from '@/app/_lib/session';
import { closeDsr } from '@/modules/access';
import { db } from '@/platform/db';

// Office → Requests: answer an open request. The access module authorises dsr.handle in the request's
// company, refuses one's own request, a closed one and (until slice 1.3) a refusal, and logs dsr.answered
// in the same transaction as the status change.

export async function closeRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseCloseDsrForm(formData);
    await closeDsr(db(), actor, input);
    revalidatePath('/office/requests');
    revalidatePath(`/office/requests/${input.id}`);
    return okState(input.outcome === 'answered' ? 'office.requests.answered' : 'office.requests.refused');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'office.requests.close');
  }
}
