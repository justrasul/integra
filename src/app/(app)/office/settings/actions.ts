'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { actionActor } from '@/app/_lib/session';
import { authorizeInAnyCompany } from '@/modules/access';
import { approveSettings, ConfigValidationError, proposeSettings } from '@/modules/config';
import { db } from '@/platform/db';

// Settings versions: propose a new version (validated against the settings schema), approve one.
// The config module refuses approval by the proposer (two people, ADR 0008) and logs both actions.

export async function proposeSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    // The role first, then the document: a person without the role gets the no-access message and
    // no field names (security check WEB-F09). The config module checks the company again.
    authorizeInAnyCompany(actor, 'config.propose');
    const raw = formData.get('content');
    let content: unknown;
    try {
      content = JSON.parse(typeof raw === 'string' ? raw : '');
    } catch {
      throw new ConfigValidationError([{ path: 'content', code: 'errors.field.invalid_format', values: {} }]);
    }
    const note = formData.get('note');
    const version = await proposeSettings(db(), actor, content, typeof note === 'string' ? note : '');
    revalidatePath('/office/settings');
    return okState('settings.propose.done', { version: version.version });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'config.propose');
  }
}

export async function approveSettingsAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const actor = await actionActor();
    const id = formData.get('id');
    const version = await approveSettings(db(), actor, typeof id === 'string' ? id : '');
    revalidatePath('/office/settings');
    return okState('settings.approve.done', { version: version.version });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'config.approve');
  }
}
