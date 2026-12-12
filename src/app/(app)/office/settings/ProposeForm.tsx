'use client';

import { useTranslations } from 'next-intl';
import type { ActionState } from '@/app/_lib/action-state';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { proposeSettingsAction } from './actions';

const IDLE: ActionState = { status: 'idle' };

/** Propose a new settings version: the whole document as JSON, plus what changes and why. */
export function ProposeForm({ content, noteMaxLength }: { content: string; noteMaxLength: number }) {
  const t = useTranslations('settings');
  const tc = useTranslations('common');
  const [state, onSubmit, pending] = useFormAction(proposeSettingsAction, IDLE);
  const fields = state.fields ?? {};
  const documentIssues = Object.entries(fields).filter(([name]) => name !== 'note');
  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4" data-testid="settings-propose-form">
      <FormMessage state={state} testId="settings-propose-result" />
      <div className="field">
        <label htmlFor="settings-content" className="label">
          {t('propose.contentLabel')}
        </label>
        <textarea
          id="settings-content"
          name="content"
          data-testid="settings-content"
          defaultValue={content}
          rows={18}
          spellCheck={false}
          aria-invalid={documentIssues.length > 0 ? true : undefined}
          aria-describedby="settings-content-hint settings-content-issues"
          className="input input-mono text-[0.8125rem] leading-5"
          dir="ltr"
        />
        <p id="settings-content-hint" className="hint">
          {t('propose.contentHint')}
        </p>
        {documentIssues.length > 0 ? (
          <ul id="settings-content-issues" className="flex flex-col gap-1">
            {documentIssues.map(([path, message]) => (
              <li key={path} className="field-error">
                <code dir="ltr">{path}</code> {message}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      <div className="field">
        <label htmlFor="settings-note" className="label">
          {t('propose.noteLabel')}
        </label>
        <input
          id="settings-note"
          name="note"
          data-testid="settings-note"
          type="text"
          required
          maxLength={noteMaxLength}
          aria-invalid={fields.note ? true : undefined}
          aria-describedby="settings-note-msg"
          className="input"
        />
        <FieldError id="settings-note-msg" message={fields.note} />
      </div>
      <div>
        <SubmitButton pendingText={tc('actions.saving')} pending={pending} testId="settings-propose-submit">
          {t('propose.submit')}
        </SubmitButton>
      </div>
    </form>
  );
}
