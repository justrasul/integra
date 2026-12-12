'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { type FormField, NAME_LANGUAGES } from '@/app/_lib/dictionary-form';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import type { DictionaryKind } from '@/modules/config';
import { createEntryAction, type DictionaryFormState, updateEntryAction } from './actions';

export interface Choice {
  value: string;
  label: string;
}

export interface DictionaryFormOptions {
  companies: Choice[];
  stages: Choice[];
  roles: Choice[];
  units: Choice[];
}

const IDLE: DictionaryFormState = { status: 'idle' };

const NAME_LABEL = { en: 'nameEn', ru: 'nameRu', kk: 'nameKk' } as const;

/** Add or edit form of one dictionary, built from the field list in _lib/dictionary-form. */
export function DictionaryForm({
  mode,
  kind,
  fields,
  options,
  values = {},
  id,
  revision,
}: {
  mode: 'create' | 'update';
  kind: DictionaryKind;
  fields: readonly FormField[];
  options: DictionaryFormOptions;
  values?: Record<string, string | boolean>;
  id?: string;
  revision?: number;
}) {
  const t = useTranslations('office');
  const tc = useTranslations('common');
  const [state, onSubmit, pending] = useFormAction(
    mode === 'create' ? createEntryAction : updateEntryAction,
    IDLE,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const errors = state.fields ?? {};
  // The revision this form was loaded with, moved on only by this form's own successful save. The
  // page re-renders with the latest revision after any change; sending that one would overwrite a
  // colleague's edit without the conflict check, so the prop is read once.
  const [loadedRevision] = useState(revision);
  const expectedRevision = state.status === 'ok' && state.data ? state.data.revision : loadedRevision;

  useEffect(() => {
    if (mode === 'create' && state.status === 'ok' && state.at) formRef.current?.reset();
  }, [mode, state.status, state.at]);

  const prefix = `${mode}-${kind}`;

  function control(field: FormField) {
    const fid = `${prefix}-${field.name}`;
    const err = errors[field.name];
    const describedBy = err ? `${fid}-msg` : undefined;
    const value = values[field.name];
    const text = typeof value === 'string' ? value : '';
    const common = {
      id: fid,
      name: field.name,
      'aria-invalid': err ? true : undefined,
      'data-testid': `dictionary-field-${field.name}`,
    } as const;

    switch (field.type) {
      case 'name':
        return (
          <fieldset key={field.name} className="flex flex-col gap-3 sm:col-span-2">
            <legend className="label mb-1">{t('fields.name')}</legend>
            <p className="hint">{t('fields.nameHint')}</p>
            <div className="grid gap-3 sm:grid-cols-3">
              {NAME_LANGUAGES.map((lang) => {
                const key = `name.${lang}`;
                const nid = `${prefix}-name-${lang}`;
                const nerr = errors[key] ?? (lang === 'en' ? errors.name : undefined);
                return (
                  <div key={lang} className="field">
                    <label htmlFor={nid} className="label">
                      {t(`fields.${NAME_LABEL[lang]}`)}
                      {lang === 'en' ? null : (
                        <span className="font-normal text-muted"> · {tc('state.optional')}</span>
                      )}
                    </label>
                    <input
                      id={nid}
                      name={key}
                      lang={lang}
                      type="text"
                      maxLength={200}
                      required={lang === 'en'}
                      defaultValue={typeof values[key] === 'string' ? (values[key] as string) : ''}
                      aria-invalid={nerr ? true : undefined}
                      aria-describedby={nerr ? `${nid}-msg` : undefined}
                      className="input"
                      data-testid={`dictionary-field-name-${lang}`}
                    />
                    <FieldError id={`${nid}-msg`} message={nerr} />
                  </div>
                );
              })}
            </div>
          </fieldset>
        );
      case 'bool':
        return (
          <div key={field.name} className="field justify-end">
            <label className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                {...common}
                defaultChecked={value === true}
                aria-describedby={describedBy}
              />
              <span className="font-semibold">{t(`fields.${field.label}`)}</span>
            </label>
            {field.name === 'isTerminal' ? <p className="hint">{t('fields.terminalHint')}</p> : null}
            <FieldError id={`${fid}-msg`} message={err} />
          </div>
        );
      case 'company':
      case 'optionalCompany':
      case 'stage':
      case 'unit':
      case 'role': {
        const choices =
          field.type === 'stage'
            ? options.stages
            : field.type === 'unit'
              ? options.units
              : field.type === 'role'
                ? options.roles
                : options.companies;
        const emptyLabel =
          field.type === 'optionalCompany'
            ? t('fields.holdingWide')
            : field.type === 'role'
              ? t('fields.notAssigned')
              : null;
        return (
          <div key={field.name} className="field">
            <label htmlFor={fid} className="label">
              {t(`fields.${field.label}`)}
            </label>
            <select {...common} defaultValue={text} aria-describedby={describedBy} className="input">
              {emptyLabel !== null ? <option value="">{emptyLabel}</option> : <option value="" disabled />}
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <FieldError id={`${fid}-msg`} message={err} />
          </div>
        );
      }
      case 'int':
      case 'optionalInt':
        return (
          <div key={field.name} className="field">
            <label htmlFor={fid} className="label">
              {t(`fields.${field.label}`)}
              {field.type === 'optionalInt' ? (
                <span className="font-normal text-muted"> · {tc('state.optional')}</span>
              ) : null}
            </label>
            <input
              {...common}
              type="number"
              inputMode="numeric"
              step={1}
              defaultValue={text}
              required={field.type === 'int'}
              aria-describedby={describedBy}
              className="input"
            />
            <FieldError id={`${fid}-msg`} message={err} />
          </div>
        );
      default:
        return (
          <div key={field.name} className="field">
            <label htmlFor={fid} className="label">
              {t(`fields.${field.label}`)}
            </label>
            <input
              {...common}
              type="text"
              required
              autoComplete="off"
              spellCheck={false}
              maxLength={41}
              defaultValue={text}
              aria-describedby={`${fid}-hint${err ? ` ${fid}-msg` : ''}`}
              className="input input-mono"
              dir="ltr"
            />
            <p id={`${fid}-hint`} className="hint">
              {t('fields.codeHint')}
            </p>
            <FieldError id={`${fid}-msg`} message={err} />
          </div>
        );
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={onSubmit}
      noValidate
      className="flex flex-col gap-4"
      data-testid={`dictionary-${mode}-form`}
      data-kind={kind}
    >
      <FormMessage state={state} testId={`dictionary-${mode}-result`} />
      <input type="hidden" name="kind" value={kind} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {expectedRevision !== undefined ? (
        <input type="hidden" name="revision" value={expectedRevision} />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">{fields.map((f) => control(f))}</div>
      <div>
        <SubmitButton
          pendingText={tc('actions.saving')}
          pending={pending}
          testId={`dictionary-${mode}-submit`}
        >
          {mode === 'create' ? tc('actions.add') : tc('actions.save')}
        </SubmitButton>
      </div>
    </form>
  );
}
