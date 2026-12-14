import type { Metadata } from 'next';
import Link from 'next/link';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { AFTER_REACCEPT, crossBorderTickVisible, reacceptReason } from '@/app/_lib/consent-view';
import { safeNextPath } from '@/app/_lib/safe-next';
import { requirePageActor } from '@/app/_lib/session';
import { PageHeader } from '@/components/PageHeader';
import { consentDraftNotices, liveConsents, needsReacceptance } from '@/modules/access';
import { getAiSwitches } from '@/modules/config';
import { loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { ReacceptForm } from './ReacceptForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.consent.reaccept');
  return { title: t('title') };
}

const INTRO = {
  changed: 'introChanged',
  withdrawn: 'introWithdrawn',
  none: 'introNone',
  ai_choice: 'introAiChoice',
} as const;

/**
 * Re-acceptance (slice 1.2): shown before the submission form to a person whose consent names an older
 * wording, who withdrew it, or who has no AI choice at the current wording. The current text, the
 * personal-data tick and the AI choice with neither option preselected: the earlier AI choice is not
 * carried over (§L item 28).
 */
export default async function ConsentPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const actor = await requirePageActor('/consent');
  const { next: rawNext } = await searchParams;
  const next = safeNextPath(rawNext, AFTER_REACCEPT);
  const locale = await getLocale();
  const t = await getTranslations('auth.consent.reaccept');
  const [live, switches] = await Promise.all([liveConsents(db(), actor), getAiSwitches(db())]);

  if (!needsReacceptance(live)) {
    const tc = await getTranslations('common.actions');
    return (
      <>
        <PageHeader title={t('title')} />
        <section className="card max-w-xl p-5" data-testid="reaccept-up-to-date">
          <p>{t('upToDate')}</p>
          <p className="mt-4 flex flex-wrap gap-2">
            <Link href={next} className="btn btn-primary" data-testid="reaccept-continue">
              {tc('continue')}
            </Link>
          </p>
        </section>
      </>
    );
  }

  const reason = reacceptReason(live);
  return (
    <NextIntlClientProvider messages={loadMessages(locale, ['common', 'errors', 'nav', 'auth', 'privacy'])}>
      <PageHeader title={t('title')} />
      <section className="card max-w-xl p-5 sm:p-6" data-testid="reaccept" data-reason={reason}>
        <p className="text-text-2" data-testid="reaccept-intro">
          {t(INTRO[reason])}
        </p>
        {reason === 'changed' && live.acceptedVersion ? (
          <p className="hint mt-2 mono" data-testid="reaccept-versions">
            {t('versions', { accepted: live.acceptedVersion, current: live.textVersion })}
          </p>
        ) : null}
        <div className="mt-5">
          <ReacceptForm
            next={next}
            notices={consentDraftNotices(locale)}
            crossBorder={crossBorderTickVisible(switches) ? 'tick' : 'nothing_abroad'}
          />
        </div>
      </section>
    </NextIntlClientProvider>
  );
}
