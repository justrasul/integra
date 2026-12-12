'use server';

import { revalidatePath } from 'next/cache';
import { unstable_rethrow } from 'next/navigation';
import { errorState, okState } from '@/app/_lib/action-errors';
import type { ActionState } from '@/app/_lib/action-state';
import { createInputFromForm, revisionFromForm, updateInputFromForm } from '@/app/_lib/dictionary-form';
import { actionActor } from '@/app/_lib/session';
import {
  type DictionaryCreateInput,
  type DictionaryKind,
  type DictionaryUpdateInput,
  dictionaries,
  isDictionaryKind,
} from '@/modules/config';
import { db } from '@/platform/db';
import { DomainError } from '@/platform/errors';

// Dictionary changes. Each action re-checks the session; the config module authorises, validates,
// writes the new revision and the audit entry in one transaction.

function kindOf(formData: FormData): DictionaryKind {
  const kind = formData.get('kind');
  if (!isDictionaryKind(kind)) throw new DomainError('errors.not_found');
  return kind;
}

function idOf(formData: FormData): string {
  const id = formData.get('id');
  if (typeof id !== 'string' || id === '') throw new DomainError('errors.not_found');
  return id;
}

function revisionOf(formData: FormData): number {
  const revision = revisionFromForm(formData);
  if (revision === null) throw new DomainError('errors.conflict.stale_revision');
  return revision;
}

/** The answer of the add and edit forms; an edit also returns the revision it saved. */
export type DictionaryFormState = ActionState<{ revision: number } | undefined>;

export async function createEntryAction(
  _prev: DictionaryFormState,
  formData: FormData,
): Promise<DictionaryFormState> {
  try {
    const actor = await actionActor();
    const kind = kindOf(formData);
    const input = createInputFromForm(kind, formData) as unknown as DictionaryCreateInput<typeof kind>;
    await dictionaries.create(db(), actor, kind, input);
    revalidatePath('/office/dictionaries');
    return okState('office.created');
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'dictionary.create');
  }
}

export async function updateEntryAction(
  _prev: DictionaryFormState,
  formData: FormData,
): Promise<DictionaryFormState> {
  try {
    const actor = await actionActor();
    const kind = kindOf(formData);
    const id = idOf(formData);
    const changes = updateInputFromForm(kind, formData) as unknown as DictionaryUpdateInput<typeof kind>;
    const entry = await dictionaries.update(db(), actor, kind, id, changes, revisionOf(formData));
    revalidatePath('/office/dictionaries', 'layout');
    return okState('office.saved', { revision: entry.revision }, { revision: entry.revision });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'dictionary.update');
  }
}

/** The answer of deactivate and reactivate, with the revision the change saved. */
export type ActiveToggleState = ActionState<{ revision: number } | undefined>;

export async function setActiveAction(
  _prev: ActiveToggleState,
  formData: FormData,
): Promise<ActiveToggleState> {
  try {
    const actor = await actionActor();
    const kind = kindOf(formData);
    const id = idOf(formData);
    const revision = revisionOf(formData);
    const activate = formData.get('active') === '1';
    const entry = activate
      ? await dictionaries.reactivate(db(), actor, kind, id, revision)
      : await dictionaries.deactivate(db(), actor, kind, id, revision);
    revalidatePath('/office/dictionaries', 'layout');
    return okState(activate ? 'office.reactivated' : 'office.deactivated', {}, { revision: entry.revision });
  } catch (err) {
    unstable_rethrow(err);
    return errorState(err, 'dictionary.setActive');
  }
}
