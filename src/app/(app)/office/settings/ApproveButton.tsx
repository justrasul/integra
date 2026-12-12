'use client';

import { useTranslations } from 'next-intl';
import { type FormEvent, useActionState } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { approveSettingsAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/** Approve a pending version; a refusal (e.g. the proposer approving their own change) is shown. */
export function ApproveButton({ id, version }: { id: string; version: number }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [state, action] = useActionState(approveSettingsAction, IDLE);
  function confirmApprove(event: FormEvent<HTMLFormElement>) {
    if (!window.confirm(t('approve.confirm', { version }))) event.preventDefault();
  }
  return (
    <form action={action} onSubmit={confirmApprove} className="flex flex-col items-start gap-2">
      <input type="hidden" name="id" value={id} />
      <SubmitButton
        className="btn-sm"
        pendingText={tc('actions.saving')}
        testId={`settings-approve-${version}`}
      >
        {t('approve.action')}
      </SubmitButton>
      <FormMessage state={state} testId={`settings-approve-result-${version}`} />
    </form>
  );
}
