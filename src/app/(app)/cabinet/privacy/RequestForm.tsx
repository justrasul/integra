'use client';

import { useTranslations } from 'next-intl';
import { useRef } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import type { FiledDsrKind } from '@/modules/access';
import { fileRequestAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/** Make a request about one's own personal data; no kind is preselected. */
export function RequestForm({ kinds }: { kinds: readonly FiledDsrKind[] }) {
  const t = useTranslations('privacy.requests');
  const td = useTranslations('dsr');
  const formRef = useRef<HTMLFormElement>(null);
  const [state, onSubmit, pending] = useFormAction(fileRequestAction, IDLE, {
    onOk: () => formRef.current?.reset(),
  });
  const message = state.fields?.kind;
  return (
    <form ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4" noValidate data-testid="dsr-form">
      <FormMessage state={state} testId="dsr-form-message" />
      <fieldset
        className="flex min-w-0 flex-col gap-2"
        aria-describedby="dsr-kind-msg"
        aria-invalid={message ? true : undefined}
      >
        <legend className="label mb-1">{t('kindLabel')}</legend>
        {kinds.map((kind) => (
          <label key={kind} className="flex min-h-11 items-start gap-3">
            <input
              type="radio"
              name="kind"
              value={kind}
              required
              className="mt-0.5 shrink-0"
              data-testid={`dsr-kind-${kind}`}
            />
            <span>
              <span className="font-semibold">{td(`kind.${kind}`)}</span>
              <span className="hint block">{td(`kindHint.${kind}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <FieldError id="dsr-kind-msg" message={message} />
      <SubmitButton pendingText={t('submitting')} pending={pending} testId="dsr-submit">
        {t('submit')}
      </SubmitButton>
    </form>
  );
}
