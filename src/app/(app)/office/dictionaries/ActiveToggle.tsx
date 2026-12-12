'use client';

import { useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import { SubmitButton } from '@/components/SubmitButton';
import { useButtonAction } from '@/components/useFormAction';
import type { DictionaryKind } from '@/modules/config';
import { type ActiveToggleState, setActiveAction } from './actions';

const IDLE: ActiveToggleState = { status: 'idle' };

/**
 * Deactivate (with confirmation) or reactivate one entry. The confirmation goes to the page's
 * confirmation area (the button changes or its row disappears); a refusal is shown next to the button.
 * `onChanged` receives the revision the change saved, for a form on the same page that edits the entry.
 */
export function ActiveToggle({
  kind,
  id,
  revision,
  active,
  name,
  onChanged,
}: {
  kind: DictionaryKind;
  id: string;
  revision: number;
  active: boolean;
  name: string;
  onChanged?: (revision: number) => void;
}) {
  const t = useTranslations('office');
  const tc = useTranslations('common');
  const [state, action] = useButtonAction(setActiveAction, IDLE, {
    announce: true,
    onOk: (next) => {
      if (next.data) onChanged?.(next.data.revision);
    },
  });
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
        <span role="alert" className="field-error max-w-60" data-testid="dictionary-toggle-error">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
