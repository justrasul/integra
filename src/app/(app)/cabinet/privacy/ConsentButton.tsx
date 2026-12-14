'use client';

import { useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { SubmitButton } from '@/components/SubmitButton';
import { useButtonAction } from '@/components/useFormAction';
import { grantAction, withdrawAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/**
 * One consent change in Privacy: grant (AI review on, transfer abroad) or withdraw. A withdrawal of the
 * personal-data consent asks for confirmation first. The confirmation is announced on the page.
 */
export function ConsentButton({
  mode,
  purpose,
  label,
  confirm,
  testId,
}: {
  mode: 'grant' | 'withdraw';
  purpose: 'personal_data' | 'ai_processing' | 'cross_border_transfer';
  label: string;
  /** Asked before a withdrawal that stops more than the one purpose. */
  confirm?: string;
  testId: string;
}) {
  const tc = useTranslations('common');
  const [state, action] = useButtonAction(mode === 'grant' ? grantAction : withdrawAction, IDLE);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    if (confirm && !window.confirm(confirm)) event.preventDefault();
  }
  return (
    <form action={action} onSubmit={onSubmit} className="flex flex-col items-start gap-1">
      <input type="hidden" name="purpose" value={purpose} />
      <SubmitButton
        variant={mode === 'grant' ? 'primary' : 'secondary'}
        pendingText={tc('actions.saving')}
        testId={testId}
      >
        {label}
      </SubmitButton>
      {state.status === 'error' ? (
        <span role="alert" className="field-error" data-testid={`${testId}-error`}>
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
