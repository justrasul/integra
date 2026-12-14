import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { aiReviewValue, reacceptPath } from '@/app/_lib/consent-view';
import { nameIn } from '@/app/_lib/names';
import { hasAuthorRole } from '@/app/_lib/nav';
import { requestFormat } from '@/app/_lib/request-format';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { liveConsents, needsReacceptance } from '@/modules/access';
import { loadMessages } from '@/modules/i18n';
import { getIntakeOptions, listOwnOpenSubmissions } from '@/modules/intake';
import { db } from '@/platform/db';
import { StartForm } from './forms';
import { StepList } from './StepList';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('intake.entry');
  return { title: t('title') };
}

/**
 * The entry of the submission form and its first step, the level (slice 1.3). The server-side guard
 * runs first, as in slice 1.2: a person without a live personal-data consent at the current wording, or
 * without an AI choice at it, goes to the re-acceptance screen and comes back here. The page shows the
 * live AI choice with a link to Privacy, never a second tick (§D.2, "One AI choice"), the person's
 * unfinished submissions, and the level form: C1 by default, C2 only where the settings offer it, C3
 * refused with its reason.
 */
export default async function SubmitPage() {
  const actor = await requirePageActor('/submit');
  if (!hasAuthorRole(actor)) return <Forbidden />;
  const live = await liveConsents(db(), actor);
  if (needsReacceptance(live)) redirect(reacceptPath('/submit'));

  const t = await getTranslations('intake.entry');
  const tl = await getTranslations('intake.level');
  const tp = await getTranslations('privacy.ai');
  const fmt = await requestFormat();
  const ai = aiReviewValue(live);
  const [options, open] = await Promise.all([
    getIntakeOptions(db(), actor),
    listOwnOpenSubmissions(db(), actor),
  ]);
  const nameOf = new Map(options.companies.map((c) => [c.companyId, nameIn(c.nameI18n, fmt.locale)]));
  const authorCompanies = options.levels.map((l) => ({
    id: l.companyId,
    name: nameOf.get(l.companyId) ?? l.companyId,
  }));
  const offered = Object.fromEntries(options.levels.map((l) => [l.companyId, [...l.offered]]));

  return (
    <NextIntlClientProvider messages={loadMessages(fmt.locale, ['common', 'errors', 'nav', 'intake'])}>
      <PageHeader title={t('title')} subtitle={t('intro')} />
      <div className="flex max-w-xl flex-col gap-4">
        <StepList current="level" />
        <section className="card p-5" aria-labelledby="submit-ai-title" data-testid="submit-entry">
          <h2 id="submit-ai-title" className="text-lg font-bold" data-testid="submit-ai" data-ai={ai}>
            {ai === 'on' ? tp('on') : tp('off')}
          </h2>
          <p className="mt-2 text-text-2">{ai === 'on' ? t('aiOnNote') : t('aiOffNote')}</p>
          <p className="mt-4">
            <Link href="/cabinet/privacy" className="btn btn-secondary" data-testid="submit-change-ai">
              {t('change')}
            </Link>
          </p>
        </section>

        {open.length > 0 ? (
          <section className="card p-5" aria-labelledby="submit-open-title" data-testid="submit-open">
            <h2 id="submit-open-title" className="text-lg font-bold">
              {t('open')}
            </h2>
            <ul className="mt-3 flex flex-col gap-2">
              {open.map((s) => (
                <li
                  key={s.submissionId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-[12px] border border-line p-3"
                  data-testid="submit-open-item"
                  data-state={s.state}
                >
                  <span>
                    <span className="block font-semibold">{t(`state.${s.state}` as 'state.draft')}</span>
                    <span className="hint block">{t('openStarted', { date: fmt.date(s.createdAt) })}</span>
                  </span>
                  <Link href={`/submit/${s.submissionId}`} className="btn btn-secondary btn-sm">
                    {t('continue')}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="card p-5" aria-labelledby="submit-start-title">
          <h2 id="submit-start-title" className="mb-4 text-lg font-bold">
            {tl('title')}
          </h2>
          {authorCompanies.length === 0 ? (
            <Forbidden />
          ) : (
            <StartForm companies={authorCompanies} offered={offered} />
          )}
        </section>
      </div>
    </NextIntlClientProvider>
  );
}
