'use client';

import { useTranslations } from 'next-intl';
import type { FormEvent } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useButtonAction, useFormAction } from '@/components/useFormAction';
import { closeRequestAction, refuseRequestAction } from '../actions';

const IDLE: ActionState = { status: 'idle' };

export interface ReasonOption {
  id: string;
  /** The dictionary name in the reader's language (data, not interface text). */
  name: string;
}

/**
 * Answer or refuse an open request. A refusal (slice 1.3) needs a reason from the rejection-reasons
 * dictionary and a reply the person reads in Privacy, and asks for confirmation first. The page confirms
 * the result.
 */
export function CloseRequestButtons({ id, reasons }: { id: string; reasons: ReasonOption[] }) {
  const t = useTranslations('office.requests');
  const tc = useTranslations('common');
  const [state, action] = useButtonAction(closeRequestAction, IDLE);
  const [refusal, onRefuse, refusing] = useFormAction(refuseRequestAction, IDLE, { announce: true });
  function confirmFirst(event: FormEvent<HTMLFormElement>) {
    if (!window.confirm(t('refuseConfirm'))) {
      event.preventDefault();
      return;
    }
    onRefuse(event);
  }
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-col items-start gap-2" data-testid="dsr-close">
        <input type="hidden" name="id" value={id} />
        <div className="flex flex-wrap gap-2">
          <SubmitButton
            name="outcome"
            value="answered"
            pendingText={tc('actions.saving')}
            testId="dsr-answer"
          >
            {t('answer')}
          </SubmitButton>
        </div>
        {state.status === 'error' ? (
          <span role="alert" className="field-error" data-testid="dsr-close-error">
            {state.message}
          </span>
        ) : null}
      </form>

      <details className="rounded-[12px] border border-line p-3" data-testid="dsr-refuse-open">
        <summary className="cursor-pointer font-semibold">{t('refuse')}</summary>
        {reasons.length === 0 ? (
          <p className="notice notice-warn mt-3" data-testid="dsr-refuse-no-reasons">
            {t('noReasons')}
          </p>
        ) : (
          <form
            onSubmit={confirmFirst}
            className="mt-3 flex flex-col gap-3"
            noValidate
            data-testid="dsr-refuse-form"
          >
            <FormMessage state={refusal} testId="dsr-refuse-message" />
            <input type="hidden" name="id" value={id} />
            <div className="field">
              <label htmlFor="dsr-refuse-reason" className="label">
                {t('reason')}
              </label>
              <select
                id="dsr-refuse-reason"
                name="reasonId"
                defaultValue=""
                className="input"
                aria-describedby="dsr-refuse-reason-hint dsr-refuse-reason-msg"
                data-testid="dsr-refuse-reason"
              >
                <option value="">{t('reasonNone')}</option>
                {reasons.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
              <p id="dsr-refuse-reason-hint" className="hint">
                {t('reasonHint')}
              </p>
              <FieldError id="dsr-refuse-reason-msg" message={refusal.fields?.reasonId} />
            </div>
            <div className="field">
              <label htmlFor="dsr-refuse-text" className="label">
                {t('reply')}
              </label>
              <textarea
                id="dsr-refuse-text"
                name="responseText"
                rows={4}
                className="input"
                aria-describedby="dsr-refuse-text-hint dsr-refuse-text-msg"
                data-testid="dsr-refuse-text"
              />
              <p id="dsr-refuse-text-hint" className="hint">
                {t('replyHint')}
              </p>
              <FieldError id="dsr-refuse-text-msg" message={refusal.fields?.responseText} />
            </div>
            <SubmitButton
              variant="danger"
              pendingText={tc('actions.saving')}
              pending={refusing}
              testId="dsr-refuse"
            >
              {t('refuse')}
            </SubmitButton>
          </form>
        )}
      </details>
    </div>
  );
}
