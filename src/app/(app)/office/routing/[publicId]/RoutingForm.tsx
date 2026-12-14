'use client';

import { useTranslations } from 'next-intl';
import type { ActionState } from '@/app/_lib/action-state';
import { FieldError, FormMessage } from '@/components/FormMessage';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { routeTopicAction } from '../actions';

const IDLE: ActionState = { status: 'idle' };

export interface Option {
  id: string;
  /** A dictionary name or a person's name (data, not interface text). */
  name: string;
}

export interface CuratorOption extends Option {
  defaultCurator: boolean;
}

/**
 * The routing form: department and curator for the chosen company and line, and the English title and
 * summary when the card is in another language. The routing module checks every choice again.
 */
export function RoutingForm({
  topicId,
  publicId,
  revision,
  companyId,
  businessLineId,
  proposalId,
  departments,
  departmentId,
  curators,
  curatorId,
  canonical,
  reroute,
}: {
  topicId: string;
  publicId: string;
  revision: number;
  companyId: string;
  businessLineId: string | null;
  proposalId: string | null;
  departments: Option[];
  departmentId: string | null;
  curators: CuratorOption[];
  curatorId: string | null;
  /** Which English texts a person still has to write (the card is not in English). */
  canonical: { title: boolean; summary: boolean };
  reroute: boolean;
}) {
  const t = useTranslations('routing.form');
  const [state, onSubmit, pending] = useFormAction(routeTopicAction, IDLE);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate data-testid="routing-form">
      <FormMessage state={state} testId="routing-message" />
      <input type="hidden" name="topicId" value={topicId} />
      <input type="hidden" name="publicId" value={publicId} />
      <input type="hidden" name="revision" value={revision} />
      <input type="hidden" name="companyId" value={companyId} />
      <input type="hidden" name="businessLineId" value={businessLineId ?? ''} />
      <input type="hidden" name="proposalId" value={proposalId ?? ''} />
      <input type="hidden" name="needTitle" value={canonical.title ? '1' : '0'} />
      <input type="hidden" name="needSummary" value={canonical.summary ? '1' : '0'} />

      <div className="field">
        <label htmlFor="routing-department" className="label">
          {t('department')}
        </label>
        <select
          id="routing-department"
          name="departmentId"
          defaultValue={departmentId ?? ''}
          className="input"
          aria-describedby="routing-department-msg"
          data-testid="routing-department"
        >
          <option value="">{t('departmentNone')}</option>
          {departments.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </select>
        <FieldError id="routing-department-msg" message={state.fields?.departmentId} />
      </div>

      <fieldset className="field" data-testid="routing-curators">
        <legend className="label">{t('curator')}</legend>
        {curators.length === 0 ? (
          <p className="notice notice-warn" data-testid="routing-no-curators">
            {t('noCurators')}
          </p>
        ) : null}
        <div className="flex flex-col gap-2">
          {curators.map((c) => (
            <label
              key={c.id}
              className="flex min-h-11 items-center gap-3 rounded-[12px] border border-line p-3"
              data-testid="routing-curator"
              data-user-id={c.id}
            >
              <input type="radio" name="curatorId" value={c.id} defaultChecked={c.id === curatorId} />
              <bdi>{c.name}</bdi>
              {c.defaultCurator ? <span className="badge badge-neutral">{t('lineDefault')}</span> : null}
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-3 rounded-[12px] border border-line p-3">
            <input
              type="radio"
              name="curatorId"
              value=""
              defaultChecked={curatorId === null}
              data-testid="routing-curator-none"
            />
            <span>{t('curatorNone')}</span>
          </label>
        </div>
        <FieldError id="routing-curator-msg" message={state.fields?.curatorId} />
      </fieldset>

      {canonical.title || canonical.summary ? (
        <section className="flex flex-col gap-3" data-testid="routing-canonical">
          <p className="hint">{t('canonicalIntro')}</p>
          {canonical.title ? (
            <div className="field">
              <label htmlFor="routing-canonical-title" className="label">
                {t('canonicalTitle')}
              </label>
              <input
                id="routing-canonical-title"
                name="canonicalTitle"
                lang="en"
                dir="ltr"
                className="input"
                aria-describedby="routing-canonical-title-msg"
                data-testid="routing-canonical-title"
              />
              <FieldError id="routing-canonical-title-msg" message={state.fields?.canonicalTitle} />
            </div>
          ) : null}
          {canonical.summary ? (
            <div className="field">
              <label htmlFor="routing-canonical-summary" className="label">
                {t('canonicalSummary')}
              </label>
              <textarea
                id="routing-canonical-summary"
                name="canonicalSummary"
                rows={4}
                lang="en"
                dir="ltr"
                className="input"
                aria-describedby="routing-canonical-summary-msg"
                data-testid="routing-canonical-summary"
              />
              <FieldError id="routing-canonical-summary-msg" message={state.fields?.canonicalSummary} />
            </div>
          ) : null}
        </section>
      ) : null}

      <SubmitButton pendingText={t('routing')} pending={pending} testId="routing-confirm">
        {reroute ? t('reroute') : t('route')}
      </SubmitButton>
    </form>
  );
}
