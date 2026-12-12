'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { AI_REVIEW_FIELD } from '@/app/_lib/join-form';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { checkCodeAction, joinAction } from './actions';

const IDLE_CODE: ActionState<{ code: string }> = { status: 'idle' };
const IDLE: ActionState = { status: 'idle' };

export function JoinForm({ minPassword, maxPassword }: { minPassword: number; maxPassword: number }) {
  const t = useTranslations('auth');
  const tc = useTranslations('common');
  const [checked, onCheck, checking] = useFormAction(checkCodeAction, IDLE_CODE);
  const [joined, onJoin, joining] = useFormAction(joinAction, IDLE);
  const [code, setCode] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (checked.status === 'ok' && checked.data) setCode(checked.data.code);
  }, [checked]);

  useEffect(() => {
    if (code) nameRef.current?.focus();
  }, [code]);

  const fields = joined.fields ?? {};

  return (
    <section className="card mx-auto max-w-xl p-5 sm:p-6" aria-labelledby="join-title">
      <h1 id="join-title" className="text-2xl font-bold">
        {code ? t('join.accountTitle') : t('join.title')}
      </h1>
      <p className="mt-1 text-muted">{code ? t('join.accountIntro') : t('join.intro')}</p>

      {code === null ? (
        <form onSubmit={onCheck} className="mt-5 flex flex-col gap-4" noValidate data-testid="join-code-form">
          <FormMessage state={checked} testId="join-code-error" />
          <div className="field">
            <label htmlFor="join-code" className="label">
              {t('join.codeLabel')}
            </label>
            <input
              id="join-code"
              name="code"
              type="text"
              required
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              maxLength={64}
              aria-describedby="join-code-hint join-code-msg"
              aria-invalid={checked.fields?.code ? true : undefined}
              className="input input-mono text-lg"
              dir="ltr"
              data-testid="join-code"
            />
            <p id="join-code-hint" className="hint">
              {t('join.codeHint')}
            </p>
            <FieldError id="join-code-msg" message={checked.fields?.code} />
          </div>
          <SubmitButton pendingText={tc('state.loading')} pending={checking} testId="join-code-submit">
            {t('join.submit')}
          </SubmitButton>
          <p className="text-[0.9375rem]">
            <Link href="/sign-in" className="inline-flex min-h-11 items-center" data-testid="sign-in-link">
              {t('join.haveAccount')}
            </Link>
          </p>
        </form>
      ) : (
        <form
          onSubmit={onJoin}
          className="mt-5 flex flex-col gap-5"
          noValidate
          data-testid="join-account-form"
        >
          <p role="status" className="notice notice-ok flex flex-wrap items-center justify-between gap-2">
            <span>{t('join.codeAccepted')}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setCode(null)}>
              {t('join.changeCode')}
            </button>
          </p>
          <FormMessage state={joined} testId="join-error" />
          <input type="hidden" name="code" value={code} />

          <div className="field">
            <label htmlFor="join-name" className="label">
              {t('join.nameLabel')}
            </label>
            <input
              ref={nameRef}
              id="join-name"
              name="displayName"
              type="text"
              required
              autoComplete="name"
              maxLength={200}
              aria-describedby="join-name-hint join-name-msg"
              aria-invalid={fields.displayName ? true : undefined}
              className="input"
              data-testid="join-name"
            />
            <p id="join-name-hint" className="hint">
              {t('join.nameHint')}
            </p>
            <FieldError id="join-name-msg" message={fields.displayName} />
          </div>

          <div className="field">
            <label htmlFor="join-email" className="label">
              {t('join.emailLabel')}
            </label>
            <input
              id="join-email"
              name="email"
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              maxLength={320}
              aria-describedby="join-email-hint join-email-msg"
              aria-invalid={fields.email ? true : undefined}
              className="input"
              dir="ltr"
              data-testid="join-email"
            />
            <p id="join-email-hint" className="hint">
              {t('join.emailHint')}
            </p>
            <FieldError id="join-email-msg" message={fields.email} />
          </div>

          <div className="field">
            <label htmlFor="join-password" className="label">
              {t('join.passwordLabel')}
            </label>
            <input
              id="join-password"
              name="password"
              type="password"
              required
              autoComplete="new-password"
              minLength={minPassword}
              maxLength={maxPassword}
              aria-describedby="join-password-hint join-password-msg"
              aria-invalid={fields.password ? true : undefined}
              className="input"
              data-testid="join-password"
            />
            <p id="join-password-hint" className="hint">
              {t('join.passwordHint', { min: minPassword })}
            </p>
            <FieldError id="join-password-msg" message={fields.password} />
          </div>

          <fieldset className="flex flex-col gap-3 rounded-[12px] border border-line p-4">
            <legend className="px-1 font-display text-base font-bold">{t('join.consentTitle')}</legend>
            <p className="badge badge-warn self-start whitespace-normal">{t('consent.legalDraft')}</p>
            <label className="flex items-start gap-3">
              <input
                type="checkbox"
                name="consentPersonalData"
                required
                aria-describedby="join-consent-msg"
                aria-invalid={fields.consents ? true : undefined}
                className="mt-0.5"
                data-testid="join-consent-personal"
              />
              <span>{t('consent.personalData')}</span>
            </label>
            <FieldError id="join-consent-msg" message={fields.consents} />

            {/* An explicit choice, neither option preselected: AI review is recorded as agreed only
                when the person picks it (src/app/_lib/join-form.ts). */}
            <div className="mt-2 rounded-[12px] bg-canvas p-3">
              <h2 id="join-ai-title" className="font-display text-[0.9375rem] font-bold">
                {t('consent.aiTitle')}
              </h2>
              <p id="join-ai-notice" className="mt-1 text-text-2">
                {t('consent.aiNotice')}
              </p>
              <div
                role="radiogroup"
                aria-labelledby="join-ai-title"
                aria-describedby="join-ai-notice join-ai-msg"
                aria-required="true"
                aria-invalid={fields.aiProcessing ? true : undefined}
                className="mt-3 flex flex-col gap-2"
                data-testid="join-ai-choice"
              >
                <label className="flex min-h-11 items-start gap-3">
                  <input
                    type="radio"
                    name={AI_REVIEW_FIELD}
                    value="ai"
                    required
                    className="mt-0.5"
                    data-testid="join-ai-yes"
                  />
                  <span>{t('consent.withAi')}</span>
                </label>
                <div>
                  <label className="flex min-h-11 items-start gap-3">
                    <input
                      type="radio"
                      name={AI_REVIEW_FIELD}
                      value="no-ai"
                      aria-describedby="join-no-ai-note"
                      className="mt-0.5"
                      data-testid="join-no-ai"
                    />
                    <span>{t('consent.noAi')}</span>
                  </label>
                  <p id="join-no-ai-note" className="hint ps-[34px]">
                    {t('consent.noAiNote')}
                  </p>
                </div>
              </div>
              <FieldError id="join-ai-msg" message={fields.aiProcessing} />
            </div>
          </fieldset>

          <SubmitButton pendingText={t('join.creating')} pending={joining} testId="join-submit">
            {t('join.create')}
          </SubmitButton>
        </form>
      )}
    </section>
  );
}
