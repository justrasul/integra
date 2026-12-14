'use client';

import { useTranslations } from 'next-intl';
import type { ActionState } from '@/app/_lib/action-state';
import { SubmitButton } from '@/components/SubmitButton';
import { useButtonAction } from '@/components/useFormAction';
import { closeRequestAction } from '../actions';

const IDLE: ActionState = { status: 'idle' };

/**
 * Answer an open request. No Refuse button before slice 1.3: a refusal must carry a dictionary reason
 * and a response text the person sees, and both arrive with slice 1.3 (the service and the database
 * refuse it until then). The page confirms the result.
 */
export function CloseRequestButtons({ id }: { id: string }) {
  const t = useTranslations('office.requests');
  const tc = useTranslations('common');
  const [state, action] = useButtonAction(closeRequestAction, IDLE);
  return (
    <form action={action} className="flex flex-col items-start gap-2" data-testid="dsr-close">
      <input type="hidden" name="id" value={id} />
      <div className="flex flex-wrap gap-2">
        <SubmitButton name="outcome" value="answered" pendingText={tc('actions.saving')} testId="dsr-answer">
          {t('answer')}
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
