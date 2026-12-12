'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { requestFormat } from '@/app/_lib/request-format';
import { actionActor } from '@/app/_lib/session';
import { type IssueAccessCodeInput, issueAccessCode, revokeAccessCode } from '@/modules/access';
import { db } from '@/platform/db';

// Access codes: issue (the plain code is returned once and never stored) and revoke. The access module
// authorises, caps the confidentiality level and writes the audit entry in the same transaction.

export interface IssuedCodeView {
  code: string;
  hint: string;
  expires: string;
}

function text(formData: FormData, name: string): string | undefined {
  const v = formData.get(name);
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** Form strings to the service input; anything malformed is passed on for the service to refuse. */
export async function issueInputFromForm(formData: FormData): Promise<IssueAccessCodeInput> {
  const kind = text(formData, 'kind') === 'multi' ? 'multi' : 'single';
  const num = (name: string) => {
    const raw = text(formData, name);
    return raw === undefined ? undefined : Number(raw);
  };
  const maxUses = kind === 'multi' ? num('maxUses') : undefined;
  const validForDays = num('validForDays');
  const maxConfidentiality = num('maxConfidentiality');
  const userKind = text(formData, 'userKind') === 'employee' ? 'employee' : 'external';
  return {
    companyId: text(formData, 'companyId') ?? '',
    label: text(formData, 'label') ?? '',
    kind,
    ...(maxUses === undefined ? {} : { maxUses }),
    ...(validForDays === undefined ? {} : { validForDays }),
    ...(maxConfidentiality === undefined ? {} : { maxConfidentiality }),
    userKind,
    locale: text(formData, 'locale') ?? null,
  };
}

export async function issueCodeAction(
  _prev: ActionState<IssuedCodeView>,
  formData: FormData,
): Promise<ActionState<IssuedCodeView>> {
  try {
    const actor = await actionActor();
    const issued = await issueAccessCode(db(), actor, await issueInputFromForm(formData));
    const fmt = await requestFormat();
    revalidatePath('/office/codes');
    return okState(
      'codes.issued.title',
      {},
      {
        code: issued.code,
        hint: issued.hint,
        expires: fmt.dateTime(issued.expiresAt),
      },
    );
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'access_code.issue');
  }
}

export async function revokeCodeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const id = formData.get('id');
    await revokeAccessCode(db(), actor, typeof id === 'string' ? id : '');
    revalidatePath('/office/codes');
    return okState('codes.revoke.done');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'access_code.revoke');
  }
}
