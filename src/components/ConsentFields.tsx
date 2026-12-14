import { useTranslations } from 'next-intl';
import { AI_REVIEW_FIELD, CROSS_BORDER_FIELD, PERSONAL_DATA_FIELD } from '@/app/_lib/join-form';
import type { ConsentDraftNotice } from '@/modules/access';
import { FieldError } from './FormMessage';

/**
 * How the cross-border transfer is shown: the optional, unticked tick while the foreign path is on;
 * "Nothing is sent abroad" while it is off; nothing at all where the form cannot record it (the join
 * form, whose redemption accepts personal data and AI only; the person gives it in Privacy).
 */
export type CrossBorderMode = 'tick' | 'nothing_abroad' | 'none';

/**
 * The consent text v3, the AI notice and the AI choice, shared by the join form and the re-acceptance
 * screen (ADR 0010, amendment of slice 1.2). The wording comes from the catalogs under the keys of
 * CONSENT_TEXT_KEYS, the version a person accepts. Neither AI option is preselected: a consent is
 * recorded only for an explicit act. The draft banners come from the review state of the wording in
 * force (consentDraftNotices), the same state production start-up refuses on.
 */
export function ConsentFields({
  prefix,
  notices,
  crossBorder,
  errors,
}: {
  /** Prefix of element ids and test ids: `join` or `consent`. */
  prefix: string;
  notices: readonly ConsentDraftNotice[];
  crossBorder: CrossBorderMode;
  errors: {
    consents?: string | undefined;
    aiProcessing?: string | undefined;
    crossBorder?: string | undefined;
  };
}) {
  const t = useTranslations('auth');
  const tp = useTranslations('privacy');
  return (
    <fieldset
      className="flex min-w-0 flex-col gap-3 rounded-[12px] border border-line p-4"
      data-testid={`${prefix}-consent`}
    >
      <legend className="px-1 font-display text-base font-bold">{t('consent.v3.title')}</legend>
      {notices.length > 0 ? (
        <ul className="flex flex-col items-start gap-1.5" data-testid={`${prefix}-draft-notices`}>
          {notices.map((notice) => (
            <li key={notice} className="badge badge-warn whitespace-normal" data-notice={notice}>
              {t(notice)}
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="flex list-disc flex-col gap-2 ps-5 text-[0.9375rem] text-text-2">
        <li>{t('consent.v3.voice')}</li>
        <li>{t('consent.v3.retention')}</li>
        <li>{t('consent.v3.withdrawal')}</li>
      </ul>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          name={PERSONAL_DATA_FIELD}
          required
          aria-describedby={`${prefix}-consent-msg`}
          aria-invalid={errors.consents ? true : undefined}
          className="mt-0.5 shrink-0"
          data-testid={`${prefix}-consent-personal`}
        />
        <span>{t('consent.v3.personalData')}</span>
      </label>
      <FieldError id={`${prefix}-consent-msg`} message={errors.consents} />

      {/* An explicit choice, neither option preselected: AI review is recorded as agreed only when the
          person picks it. */}
      <div className="mt-2 rounded-[12px] bg-canvas p-3" data-testid={`${prefix}-ai-notice`}>
        <h2 id={`${prefix}-ai-title`} className="font-display text-[0.9375rem] font-bold">
          {t('ai.notice.title')}
        </h2>
        <p id={`${prefix}-ai-body`} className="mt-1 text-text-2" data-testid={`${prefix}-ai-notice-body`}>
          {t('ai.notice.body')}
        </p>
        <p className="hint mt-1">{t('ai.notice.rights')}</p>
        <div
          role="radiogroup"
          aria-labelledby={`${prefix}-ai-title`}
          aria-describedby={`${prefix}-ai-body ${prefix}-ai-msg`}
          aria-required="true"
          aria-invalid={errors.aiProcessing ? true : undefined}
          className="mt-3 flex flex-col gap-2"
          data-testid={`${prefix}-ai-choice`}
        >
          <label className="flex min-h-11 items-start gap-3">
            <input
              type="radio"
              name={AI_REVIEW_FIELD}
              value="ai"
              required
              className="mt-0.5 shrink-0"
              data-testid={`${prefix}-ai-yes`}
            />
            <span>{t('ai.choice.withAi')}</span>
          </label>
          <div>
            <label className="flex min-h-11 items-start gap-3">
              <input
                type="radio"
                name={AI_REVIEW_FIELD}
                value="no-ai"
                aria-describedby={`${prefix}-no-ai-note`}
                className="mt-0.5 shrink-0"
                data-testid={`${prefix}-no-ai`}
              />
              <span>{t('ai.choice.noAi')}</span>
            </label>
            <p id={`${prefix}-no-ai-note`} className="hint ps-[34px]">
              {t('ai.choice.noAiNote')}
            </p>
          </div>
        </div>
        <FieldError id={`${prefix}-ai-msg`} message={errors.aiProcessing} />
      </div>

      {crossBorder === 'tick' ? (
        <>
          <label className="flex items-start gap-3">
            <input
              type="checkbox"
              name={CROSS_BORDER_FIELD}
              aria-describedby={`${prefix}-cross-border-msg`}
              aria-invalid={errors.crossBorder ? true : undefined}
              className="mt-0.5 shrink-0"
              data-testid={`${prefix}-cross-border`}
            />
            <span>{t('consent.v3.crossBorder')}</span>
          </label>
          <FieldError id={`${prefix}-cross-border-msg`} message={errors.crossBorder} />
        </>
      ) : crossBorder === 'nothing_abroad' ? (
        <p className="notice notice-info" data-testid={`${prefix}-nothing-abroad`}>
          {tp('nothingAbroad')}
        </p>
      ) : null}
    </fieldset>
  );
}
