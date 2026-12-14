'use client';

import { useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { SubmitButton } from '@/components/SubmitButton';
import { useButtonAction } from '@/components/useFormAction';
import { closeRequestAction } from '../actions';

const IDLE: ActionState = { status: 'idle' };

/** Answer or refuse an open request; refusing asks for confirmation. The page confirms the result. */
export function CloseRequestButtons({ id }: { id: string }) {
  const t = useTranslations('office.requests');
  const tc = useTranslations('common');
  const [state, action] = useButtonAction(closeRequestAction, IDLE);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.value === 'refused' && !window.confirm(t('refuseConfirm'))) event.preventDefault();
  }
  return (
    <form
      action={action}
      onSubmit={onSubmit}
      className="flex flex-col items-start gap-2"
      data-testid="dsr-close"
    >
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="outcome" value="answered" pendingText={tc('actions.saving')} testId="dsr-answer">
          {t('answer')}
        </SubmitButton>
        <SubmitButton
          name="outcome"
          value="refused"
          variant="danger"
          pendingText={tc('actions.saving')}
          testId="dsr-refuse"
        >
          {t('refuse')}
        </SubmitButton>
      </div>
      {state.status === 'error' ? (
        <span role="alert" className="field-error" data-testid="dsr-close-error">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
