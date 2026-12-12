'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, useActionState } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { SubmitButton } from '@/components/SubmitButton';
import type { DictionaryKind } from '@/modules/config';
import { setActiveAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/** Deactivate (with confirmation) or reactivate one entry; shows the answer next to the button. */
export function ActiveToggle({
  kind,
  id,
  revision,
  active,
  name,
}: {
  kind: DictionaryKind;
  id: string;
  revision: number;
  active: boolean;
  name: string;
}) {
  const t = useTranslations('office');
  const tc = useTranslations('common');
  const [state, action] = useActionState(setActiveAction, IDLE);
  function confirmDeactivate(event: FormEvent<HTMLFormElement>) {
    if (active && !window.confirm(t('deactivateConfirm', { name }))) event.preventDefault();
  }
  return (
    <form action={action} onSubmit={confirmDeactivate} className="flex flex-col items-start gap-1">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="active" value={active ? '0' : '1'} />
      <SubmitButton
        variant={active ? 'danger' : 'secondary'}
        className="btn-sm"
        pendingText={tc('actions.saving')}
        testId={`dictionary-${active ? 'deactivate' : 'reactivate'}`}
      >
        {active ? t('actions.deactivate') : t('actions.reactivate')}
      </SubmitButton>
      {state.status === 'error' ? (
        <span role="alert" className="field-error max-w-60">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
