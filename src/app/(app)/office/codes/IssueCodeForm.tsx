'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { CopyButton } from '@/components/CopyButton';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { type IssuedCodeView, issueCodeAction } from './actions';

export interface IssueFormOptions {
  companies: { value: string; label: string }[];
  locales: { value: string; label: string }[];
  /** Highest confidentiality level the issuer holds anywhere (the service checks per company). */
  maxLevel: number;
  defaultValidForDays: number;
  maxValidForDays: number;
  maxUses: number;
  labelMaxLength: number;
}

const IDLE: ActionState<IssuedCodeView> = { status: 'idle' };

/** Issue form; after success the plain code is shown once, with a copy button and a warning. */
export function IssueCodeForm({ options }: { options: IssueFormOptions }) {
  const t = useTranslations('codes');
  const tc = useTranslations('common');
  const [state, onSubmit, pending] = useFormAction(issueCodeAction, IDLE);
  const [shown, setShown] = useState<IssuedCodeView | null>(null);
  const [kind, setKind] = useState<'single' | 'multi'>('single');
  const formRef = useRef<HTMLFormElement>(null);
  const issuedRef = useRef<HTMLHeadingElement>(null);
  const errors = state.fields ?? {};

  useEffect(() => {
    if (state.status === 'ok' && state.data) {
      setShown(state.data);
      formRef.current?.reset();
      setKind('single');
    }
  }, [state]);

  useEffect(() => {
    if (shown) issuedRef.current?.focus();
  }, [shown]);

  if (shown) {
    return (
      <div className="flex flex-col gap-3" data-testid="issued-code-panel">
        <h3 ref={issuedRef} tabIndex={-1} className="text-lg font-bold">
          {t('issued.title')}
        </h3>
        <p
          className="mono rounded-[12px] bg-canvas p-4 text-center text-2xl tracking-wider"
          dir="ltr"
          data-testid="issued-code"
        >
          {shown.code}
        </p>
        <p className="hint">{t('expires', { date: shown.expires })}</p>
        <p role="alert" className="notice notice-warn">
          {t('issued.copyOnce')}
        </p>
        <p className="hint">{t('afterSignIn')}</p>
        <div className="flex flex-wrap items-center gap-3">
          <CopyButton value={shown.code} label={t('issued.copy')} testId="issued-code-copy" />
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShown(null)}
            data-testid="issued-code-done"
          >
            {t('issued.done')}
          </button>
        </div>
      </div>
    );
  }

  const levels = [1, 2, 3].filter((l) => l <= Math.max(1, options.maxLevel));

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
      data-testid="code-issue-form"
    >
      {state.status === 'error' ? <FormMessage state={state} testId="code-issue-error" /> : null}
      <div className="field">
        <label htmlFor="code-company" className="label">
          {t('issue.company')}
        </label>
        <select
          id="code-company"
          name="companyId"
          className="input"
          aria-invalid={errors.companyId ? true : undefined}
          aria-describedby="code-company-msg"
          data-testid="code-company"
        >
          {options.companies.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
        <FieldError id="code-company-msg" message={errors.companyId} />
      </div>
      <div className="field">
        <label htmlFor="code-label" className="label">
          {t('issue.label')}
        </label>
        <input
          id="code-label"
          name="label"
          type="text"
          required
          maxLength={options.labelMaxLength}
          aria-invalid={errors.label ? true : undefined}
          aria-describedby="code-label-hint code-label-msg"
          className="input"
          data-testid="code-label"
        />
        <p id="code-label-hint" className="hint">
          {t('issue.labelHint')}
        </p>
        <FieldError id="code-label-msg" message={errors.label} />
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="label mb-1">{t('issue.kind')}</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            name="kind"
            value="single"
            checked={kind === 'single'}
            onChange={() => setKind('single')}
          />
          <span>{t('issue.single')}</span>
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input
            type="radio"
            name="kind"
            value="multi"
            checked={kind === 'multi'}
            onChange={() => setKind('multi')}
            data-testid="code-kind-multi"
          />
          <span>{t('issue.multi')}</span>
        </label>
      </fieldset>
      {kind === 'multi' ? (
        <div className="field">
          <label htmlFor="code-max-uses" className="label">
            {t('issue.maxUses')}
          </label>
          <input
            id="code-max-uses"
            name="maxUses"
            type="number"
            inputMode="numeric"
            min={1}
            max={options.maxUses}
            step={1}
            required
            aria-invalid={errors.maxUses ? true : undefined}
            aria-describedby="code-max-uses-msg"
            className="input"
          />
          <FieldError id="code-max-uses-msg" message={errors.maxUses} />
        </div>
      ) : null}
      <div className="field">
        <label htmlFor="code-valid-days" className="label">
          {t('issue.validForDays')}
          <span className="font-normal text-muted"> · {tc('state.optional')}</span>
        </label>
        <input
          id="code-valid-days"
          name="validForDays"
          type="number"
          inputMode="numeric"
          min={1}
          max={options.maxValidForDays}
          step={1}
          aria-invalid={errors.validForDays ? true : undefined}
          aria-describedby="code-valid-days-hint code-valid-days-msg"
          className="input"
        />
        <p id="code-valid-days-hint" className="hint">
          {t('issue.validForDaysHint', { days: options.defaultValidForDays })}
        </p>
        <FieldError id="code-valid-days-msg" message={errors.validForDays} />
      </div>
      <div className="field">
        <label htmlFor="code-confidentiality" className="label">
          {t('issue.confidentiality')}
        </label>
        <select
          id="code-confidentiality"
          name="maxConfidentiality"
          defaultValue="1"
          className="input"
          aria-invalid={errors.maxConfidentiality ? true : undefined}
          aria-describedby="code-confidentiality-msg"
        >
          {levels.map((l) => (
            <option key={l} value={l}>
              {tc(`confidentiality.c${l as 1 | 2 | 3}`)}
            </option>
          ))}
        </select>
        <FieldError id="code-confidentiality-msg" message={errors.maxConfidentiality} />
      </div>
      <div className="field">
        <label htmlFor="code-locale" className="label">
          {t('issue.locale')}
        </label>
        <select id="code-locale" name="locale" defaultValue="" className="input">
          <option value="">{t('issue.localeAuthorChooses')}</option>
          {options.locales.map((l) => (
            <option key={l.value} value={l.value} lang={l.value}>
              {l.label}
            </option>
          ))}
        </select>
      </div>
      <fieldset className="flex flex-col gap-2">
        <legend className="label mb-1">{t('issue.userKind')}</legend>
        <label className="flex min-h-11 items-center gap-3">
          <input type="radio" name="userKind" value="external" defaultChecked />
          <span>{t('issue.external')}</span>
        </label>
        <label className="flex min-h-11 items-center gap-3">
          <input type="radio" name="userKind" value="employee" />
          <span>{t('issue.employee')}</span>
        </label>
      </fieldset>
      <div>
        <SubmitButton pendingText={tc('actions.saving')} pending={pending} testId="code-issue-submit">
          {t('issue.submit')}
        </SubmitButton>
      </div>
    </form>
  );
}
