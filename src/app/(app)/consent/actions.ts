'use server';

import { redirect, unstable_rethrow } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { errorState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { parseReacceptForm } from '@/app/_lib/consent-form';
import { AFTER_REACCEPT } from '@/app/_lib/consent-view';
import { safeNextPath } from '@/app/_lib/safe-next';
import { actionActor } from '@/app/_lib/session';
import { grantConsent } from '@/modules/access';
import { db } from '@/platform/db';

// Re-acceptance (slice 1.2): the personal-data consent and the AI choice at the current text version.
// grantConsent authorises the self action, writes one consent row per purpose that changes and logs each
// as consent.recorded in the same transaction; the database refuses a row at any other version.

export async function reacceptAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const input = parseReacceptForm(formData);
    await grantConsent(db(), actor, {
      personalData: true,
      aiProcessing: input.aiProcessing,
      ...(input.crossBorderTransfer ? { crossBorderTransfer: true as const } : {}),
      locale: await getLocale(),
    });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'consent.grant');
  }
  redirect(safeNextPath(formData.get('next'), AFTER_REACCEPT));
}
