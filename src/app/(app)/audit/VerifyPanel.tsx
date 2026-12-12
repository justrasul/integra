'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useRef } from 'react';
import type { ActionState } from '@/app/_lib/action-state';
import { SubmitButton } from '@/components/SubmitButton';
import { useFormAction } from '@/components/useFormAction';
import { type VerifyView, verifyNowAction } from './actions';

const IDLE: ActionState<VerifyView> = { status: 'idle' };

/** "Verify now" and its report: a clear OK, or the list of problems found. */
export function VerifyPanel({
  companyId,
  companyNames,
}: {
  companyId: string | null;
  companyNames: Record<string, string>;
}) {
  const t = useTranslations('audit');
  const [state, onSubmit, pending] = useFormAction(verifyNowAction, IDLE);
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (state.at) resultRef.current?.focus();
  }, [state.at]);
  const report = state.data;
  return (
    <div className="flex flex-col gap-3">
      <form onSubmit={onSubmit}>
        {companyId ? <input type="hidden" name="company" value={companyId} /> : null}
        <SubmitButton pendingText={t('verify.running')} pending={pending} testId="audit-verify">
          {t('verify.action')}
        </SubmitButton>
      </form>
      {state.status !== 'idle' ? (
        <div
          ref={resultRef}
          tabIndex={-1}
          role={report?.ok ? 'status' : 'alert'}
          data-testid="audit-verify-result"
          data-ok={report ? String(report.ok) : 'error'}
          className={`notice ${report?.ok ? 'notice-ok' : 'notice-bad'} flex flex-col gap-2`}
        >
          {report ? (
            <>
              <p className="font-semibold">{report.ok ? t('chain.intact') : t('chain.broken')}</p>
              <p>
                {report.ok
                  ? t('verify.ok', { count: report.entries })
                  : t('verify.problemCount', { count: report.problemCount })}
              </p>
              <p className="text-[0.8125rem]">{t('chain.lastChecked', { when: report.verifiedAt })}</p>
              {report.problems.length > 0 ? (
                <ul className="flex flex-col gap-1.5" data-testid="audit-verify-problems">
                  {report.problems.map((p, i) => (
                    <li key={`${p.code}-${p.ref ?? i}`}>
                      <span>{t(`verify.problemKinds.${p.kind}`)}</span>{' '}
                      <code className="mono" dir="ltr">
                        {p.code}
                        {p.ref ? ` #${p.ref}` : ''}
                      </code>
                      {p.companyId ? (
                        <>
                          {' · '}
                          <bdi>{companyNames[p.companyId] ?? p.companyId}</bdi>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {report.checkpoint ? (
                <p className="text-[0.8125rem]">
                  {t('checkpoint.shortCode')}:{' '}
                  <span className="mono font-semibold" dir="ltr">
                    {report.checkpoint.shortCode}
                  </span>
                </p>
              ) : null}
            </>
          ) : (
            <p>{state.message}</p>
          )}
        </div>
      ) : null}
    </div>
  );
}
