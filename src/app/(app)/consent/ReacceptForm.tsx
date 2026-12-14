'use client';

import { useTranslations } from 'next-intl';
import type { ActionState } from '@/app/_lib/action-state';
import { ConsentFields, type CrossBorderMode } from '@/components/ConsentFields';
import { FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import type { ConsentDraftNotice } from '@/modules/access';
import { reacceptAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/** The current wording with both controls again: personal data (required) and the AI choice, unchosen. */
export function ReacceptForm({
  next,
  notices,
  crossBorder,
}: {
  next: string;
  notices: readonly ConsentDraftNotice[];
  crossBorder: CrossBorderMode;
}) {
  const t = useTranslations('auth.consent.reaccept');
  const [state, onSubmit, pending] = useFormAction(reacceptAction, IDLE);
  const fields = state.fields ?? {};
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate data-testid="reaccept-form">
      <FormMessage state={state} testId="reaccept-error" />
      <input type="hidden" name="next" value={next} />
      <ConsentFields
        prefix="consent"
        notices={notices}
        crossBorder={crossBorder}
        errors={{
          consents: fields.consents,
          aiProcessing: fields.aiProcessing,
          crossBorder: fields.crossBorder,
        }}
      />
      <SubmitButton pendingText={t('submitting')} pending={pending} testId="reaccept-submit">
        {t('submit')}
      </SubmitButton>
    </form>
  );
}
