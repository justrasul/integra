'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { parseDsrForm, parseGrantForm, parseWithdrawForm } from '@/app/_lib/consent-form';
import { actionActor } from '@/app/_lib/session';
import { createDsr, grantConsent, withdrawConsent } from '@/modules/access';
import { db } from '@/platform/db';

// Cabinet → Privacy (slice 1.2): the person's own consents and requests. The access module authorises
// each self action, writes the rows and their audit entries in one transaction: consent.recorded for a
// grant; consent.withdrawn plus a withdrawal request answered by the system for a withdrawal;
// dsr.received for a filed request.

const PATH = '/cabinet/privacy';

const GRANTED = {
  ai_processing: 'privacy.ai.turnedOn',
  cross_border_transfer: 'privacy.crossBorder.allowedDone',
} as const;
const WITHDRAWN = {
  personal_data: 'privacy.consent.withdrawn',
  ai_processing: 'privacy.ai.turnedOff',
  cross_border_transfer: 'privacy.crossBorder.withdrawnDone',
} as const;

/** Turn AI review on again, or allow the transfer abroad (only while the foreign path is on). */
export async function grantAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const { purpose } = parseGrantForm(formData);
    const locale = await getLocale();
    await grantConsent(
      db(),
      actor,
      purpose === 'ai_processing' ? { aiProcessing: true, locale } : { crossBorderTransfer: true, locale },
    );
    revalidatePath(PATH);
    return okState(GRANTED[purpose]);
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'privacy.grant');
  }
}

/** Withdraw one consent: personal data, AI review (turns it off) or the transfer abroad. */
export async function withdrawAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const { purpose } = parseWithdrawForm(formData);
    await withdrawConsent(db(), actor, { purpose });
    revalidatePath(PATH);
    return okState(WITHDRAWN[purpose]);
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'privacy.withdraw');
  }
}

/** File a request: a copy of the data, an objection or an explanation. */
export async function fileRequestAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const { kind } = parseDsrForm(formData);
    await createDsr(db(), actor, { kind });
    revalidatePath(PATH);
    return okState('privacy.requests.done');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'privacy.request');
  }
}
