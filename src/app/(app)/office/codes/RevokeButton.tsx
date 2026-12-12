'use client';

import { useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { SubmitButton } from '@/components/SubmitButton';
import { useButtonAction } from '@/components/useFormAction';
import { revokeCodeAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/** Revoke one code (with confirmation). The button disappears once it worked: the page confirms it. */
export function RevokeButton({ id }: { id: string }) {
  const t = useTranslations('codes');
  const tc = useTranslations('common');
  const [state, action] = useButtonAction(revokeCodeAction, IDLE);
  function confirmRevoke(event: FormEvent<HTMLFormElement>) {
    if (!window.confirm(t('revoke.confirm'))) event.preventDefault();
  }
  return (
    <form action={action} onSubmit={confirmRevoke} className="flex flex-col items-start gap-1">
      <input type="hidden" name="id" value={id} />
      <SubmitButton
        variant="danger"
        className="btn-sm"
        pendingText={tc('actions.saving')}
        testId="code-revoke"
      >
        {t('revoke.action')}
      </SubmitButton>
      {state.status === 'error' ? (
        <span role="alert" className="field-error max-w-60" data-testid="code-revoke-error">
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
