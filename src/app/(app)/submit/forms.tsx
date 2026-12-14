'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { CARD_CURRENCIES } from '@/app/_lib/currencies';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { resubmitAction } from '../cabinet/actions';
import {
  answerQuestionAction,
  confirmAction,
  editCardAction,
  setLanguageAction,
  skipQuestionsAction,
  startSubmissionAction,
  submitTextAction,
} from './actions';

// The forms of the submission steps (slice 1.3). Each dispatches its server action from onSubmit
// (useFormAction), so a validation error keeps what the person typed. The pages are server components
// that pass codes, IDs and dictionary names; every label comes from the catalogs.

const IDLE = { status: 'idle' } as const;

export interface CompanyOption {
  id: string;
  /** The dictionary name in the reader's language (data, not interface text). */
  name: string;
}

/** Step "level": the author company and the level. C2 only where offered; C3 is refused by the server. */
export function StartForm({
  companies,
  offered,
}: {
  companies: CompanyOption[];
  /** Company ID → the levels offered there (1, and 2 while the switch is on and the level allows). */
  offered: Record<string, number[]>;
}) {
  const t = useTranslations('intake.level');
  const tc = useTranslations('common.confidentiality');
  const [state, onSubmit, pending] = useFormAction(startSubmissionAction, IDLE);
  const [companyId, setCompanyId] = useState(companies[0]?.id ?? '');
  const levels = offered[companyId] ?? [1];
  const companyMessage = state.fields?.companyId ?? state.fields?.company_id;
  const levelMessage = state.fields?.level ?? state.fields?.confidentiality;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate data-testid="submit-start-form">
      <FormMessage state={state} testId="submit-start-message" />
      {companies.length > 1 ? (
        <div className="field">
          <label htmlFor="submit-company" className="label">
            {t('company')}
          </label>
          <select
            id="submit-company"
            name="companyId"
            className="input"
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            aria-describedby="submit-company-hint submit-company-msg"
            data-testid="submit-company"
          >
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <p id="submit-company-hint" className="hint">
            {t('companyHint')}
          </p>
          <FieldError id="submit-company-msg" message={companyMessage} />
        </div>
      ) : (
        <div className="field">
          <input type="hidden" name="companyId" value={companyId} />
          <p className="label">{t('company')}</p>
          <p data-testid="submit-company-name">
            <bdi>{companies[0]?.name}</bdi>
          </p>
          <FieldError id="submit-company-msg" message={companyMessage} />
        </div>
      )}
      <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby="submit-level-msg">
        <legend className="label mb-1">{t('legend')}</legend>
        {[1, 2, 3]
          .filter((level) => level !== 2 || levels.includes(2))
          .map((level) => (
            <label key={level} className="flex min-h-11 items-start gap-3">
              <input
                type="radio"
                name="level"
                value={String(level)}
                defaultChecked={level === 1}
                className="mt-0.5 shrink-0"
                data-testid={`submit-level-${level}`}
              />
              <span>
                <span className="font-semibold">{tc(`c${level}` as 'c1' | 'c2' | 'c3')}</span>
                <span className="hint block">{t(`c${level}Hint` as 'c1Hint' | 'c2Hint' | 'c3Hint')}</span>
              </span>
            </label>
          ))}
      </fieldset>
      <FieldError id="submit-level-msg" message={levelMessage} />
      <SubmitButton pendingText={t('starting')} pending={pending} testId="submit-start">
        {t('start')}
      </SubmitButton>
    </form>
  );
}

/** Step "text": the typed proposal. */
export function TextForm({ submissionId }: { submissionId: string }) {
  const t = useTranslations('intake.text');
  const [state, onSubmit, pending] = useFormAction(submitTextAction, IDLE);
  const message = state.fields?.text;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate data-testid="submit-text-form">
      <FormMessage state={state} testId="submit-text-message" />
      <input type="hidden" name="submissionId" value={submissionId} />
      <div className="field">
        <label htmlFor="submit-text" className="label">
          {t('label')}
        </label>
        <textarea
          id="submit-text"
          name="text"
          rows={10}
          required
          className="input"
          aria-describedby="submit-text-hint submit-text-minimise submit-text-msg"
          aria-invalid={message ? true : undefined}
          data-testid="submit-text"
        />
        <p id="submit-text-hint" className="hint">
          {t('hint')}
        </p>
        <p id="submit-text-minimise" className="notice notice-warn" data-testid="submit-minimise">
          {t('minimise')}
        </p>
        <FieldError id="submit-text-msg" message={message} />
      </div>
      <p className="hint">{t('rulesOnly')}</p>
      <SubmitButton pendingText={t('submitting')} pending={pending} testId="submit-text-submit">
        {t('submit')}
      </SubmitButton>
    </form>
  );
}

/** The language chip's form: one of the offered content locales. */
export function LanguageForm({
  submissionId,
  revision,
  current,
  locales,
}: {
  submissionId: string;
  revision: number;
  current: string | null;
  locales: { code: string; label: string }[];
}) {
  const t = useTranslations('intake.language');
  const [state, onSubmit, pending] = useFormAction(setLanguageAction, IDLE, { announce: true });
  const message = state.fields?.language;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate data-testid="language-form">
      <FormMessage state={state} testId="language-message" />
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="revision" value={revision} />
      <div className="field">
        <label htmlFor="language-select" className="label">
          {t('label')}
        </label>
        <select
          id="language-select"
          name="language"
          className="input"
          defaultValue={current ?? ''}
          aria-describedby="language-msg"
          data-testid="language-select"
        >
          {current === null ? <option value="">{t('label')}</option> : null}
          {locales.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
        <FieldError id="language-msg" message={message} />
      </div>
      <SubmitButton variant="secondary" pendingText={t('save')} pending={pending} testId="language-save">
        {t('save')}
      </SubmitButton>
    </form>
  );
}

/** One clarifying question's answer. */
export function AnswerForm({
  submissionId,
  questionId,
  inputId,
}: {
  submissionId: string;
  questionId: string;
  /** The id of the answer box; the question text above it is its label. */
  inputId: string;
}) {
  const t = useTranslations('intake.questions');
  const [state, onSubmit, pending] = useFormAction(answerQuestionAction, IDLE, { announce: true });
  const message = state.fields?.text;
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2" noValidate data-testid="question-form">
      <FormMessage state={state} testId="question-message" />
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="questionId" value={questionId} />
      <textarea
        id={inputId}
        name="text"
        rows={3}
        className="input"
        aria-describedby={`${inputId}-msg`}
        aria-invalid={message ? true : undefined}
        data-testid="question-answer"
      />
      <FieldError id={`${inputId}-msg`} message={message} />
      <SubmitButton pendingText={t('answering')} pending={pending} testId="question-submit">
        {t('answer')}
      </SubmitButton>
    </form>
  );
}

/** "Go on without answering". */
export function SkipForm({ submissionId }: { submissionId: string }) {
  const t = useTranslations('intake.questions');
  const [state, onSubmit, pending] = useFormAction(skipQuestionsAction, IDLE);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-2" data-testid="questions-skip-form">
      <FormMessage state={state} testId="questions-skip-message" />
      <input type="hidden" name="submissionId" value={submissionId} />
      <SubmitButton variant="secondary" pendingText={t('skipping')} pending={pending} testId="questions-skip">
        {t('skip')}
      </SubmitButton>
    </form>
  );
}

export interface CardFormValues {
  title: string;
  summary: string;
  counterparty: string;
  ask: string;
  timeline_text: string;
  author_brings: string;
  proposed_company_id: string;
  amount_minor: string;
  currency: string;
  timeline_date: string;
}

const LONG_FIELDS = new Set(['summary', 'ask', 'author_brings']);
const TEXT_FIELDS = ['title', 'summary', 'counterparty', 'ask', 'timeline_text', 'author_brings'] as const;

/**
 * The card's edit form: every editable field; the level cannot change and is not on the form. With
 * `resubmit` (slice 1.4) the same form sends a returned topic's card again: `revision` is then the
 * topic's revision and the button says so.
 */
export function CardForm({
  submissionId,
  revision,
  values,
  companies,
  resubmit,
}: {
  submissionId: string;
  revision: number;
  values: CardFormValues;
  companies: CompanyOption[];
  resubmit?: { topicId: string; publicId: string; label: string; pendingLabel: string };
}) {
  const t = useTranslations('intake.card');
  const tf = useTranslations('card.field');
  const [state, onSubmit, pending] = useFormAction(resubmit ? resubmitAction : editCardAction, IDLE, {
    announce: !resubmit,
  });
  const fieldMessage = (name: string) => state.fields?.[name];
  return (
    <form
      onSubmit={onSubmit}
      className="flex flex-col gap-4"
      noValidate
      data-testid={resubmit ? 'resubmit-form' : 'card-form'}
    >
      <FormMessage state={state} testId="card-message" />
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="revision" value={revision} />
      {resubmit ? (
        <>
          <input type="hidden" name="topicId" value={resubmit.topicId} />
          <input type="hidden" name="publicId" value={resubmit.publicId} />
        </>
      ) : null}
      {TEXT_FIELDS.map((name) => (
        <div key={name} className="field">
          <label htmlFor={`card-edit-${name}`} className="label">
            {tf(name)}
          </label>
          {LONG_FIELDS.has(name) ? (
            <textarea
              id={`card-edit-${name}`}
              name={name}
              rows={3}
              defaultValue={values[name]}
              className="input"
              aria-describedby={`card-edit-${name}-msg`}
              data-testid={`card-edit-${name}`}
            />
          ) : (
            <input
              id={`card-edit-${name}`}
              name={name}
              defaultValue={values[name]}
              className="input"
              aria-describedby={`card-edit-${name}-msg`}
              data-testid={`card-edit-${name}`}
            />
          )}
          <FieldError id={`card-edit-${name}-msg`} message={fieldMessage(name)} />
        </div>
      ))}
      <div className="field">
        <label htmlFor="card-edit-company" className="label">
          {tf('proposed_company_id')}
        </label>
        <select
          id="card-edit-company"
          name="proposed_company_id"
          defaultValue={values.proposed_company_id}
          className="input"
          aria-describedby="card-edit-company-msg"
          data-testid="card-edit-proposed_company_id"
        >
          <option value="">{t('companyNone')}</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <FieldError id="card-edit-company-msg" message={fieldMessage('proposed_company_id')} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="field">
          <label htmlFor="card-edit-amount" className="label">
            {tf('amount_minor')}
          </label>
          <input
            id="card-edit-amount"
            name="amount_minor"
            inputMode="decimal"
            defaultValue={values.amount_minor}
            className="input input-mono"
            aria-describedby="card-edit-amount-hint card-edit-amount-msg"
            data-testid="card-edit-amount_minor"
          />
          <p id="card-edit-amount-hint" className="hint">
            {t('amountHint')}
          </p>
          <FieldError id="card-edit-amount-msg" message={fieldMessage('amount_minor')} />
        </div>
        <div className="field">
          <label htmlFor="card-edit-currency" className="label">
            {tf('currency')}
          </label>
          <select
            id="card-edit-currency"
            name="currency"
            defaultValue={values.currency}
            className="input"
            aria-describedby="card-edit-currency-msg"
            data-testid="card-edit-currency"
          >
            <option value="">{t('currencyNone')}</option>
            {CARD_CURRENCIES.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </select>
          <FieldError id="card-edit-currency-msg" message={fieldMessage('currency')} />
        </div>
      </div>
      <div className="field">
        <label htmlFor="card-edit-date" className="label">
          {tf('timeline_date')}
        </label>
        <input
          id="card-edit-date"
          name="timeline_date"
          type="date"
          defaultValue={values.timeline_date}
          className="input"
          aria-describedby="card-edit-date-msg"
          data-testid="card-edit-timeline_date"
        />
        <FieldError id="card-edit-date-msg" message={fieldMessage('timeline_date')} />
      </div>
      <SubmitButton
        pendingText={resubmit ? resubmit.pendingLabel : t('saving')}
        pending={pending}
        testId={resubmit ? 'resubmit-send' : 'card-save'}
      >
        {resubmit ? resubmit.label : t('save')}
      </SubmitButton>
    </form>
  );
}

/** Confirmation of the card revision the author sees. */
export function ConfirmForm({ submissionId, revision }: { submissionId: string; revision: number }) {
  const t = useTranslations('intake.confirm');
  const [state, onSubmit, pending] = useFormAction(confirmAction, IDLE);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" data-testid="confirm-form">
      <FormMessage state={state} testId="confirm-message" />
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="revision" value={revision} />
      <SubmitButton pendingText={t('submitting')} pending={pending} testId="submit-confirm">
        {t('submit')}
      </SubmitButton>
    </form>
  );
}
