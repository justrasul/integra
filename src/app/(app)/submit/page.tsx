import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { aiReviewValue, reacceptPath } from '@/app/_lib/consent-view';
import { hasAuthorRole } from '@/app/_lib/nav';
import { requirePageActor } from '@/app/_lib/session';
import { Forbidden } from '@/components/Forbidden';
import { PageHeader } from '@/components/PageHeader';
import { liveConsents, needsReacceptance } from '@/modules/access';
import { db } from '@/platform/db';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('intake.entry');
  return { title: t('title') };
}

/**
 * The entry of the submission form (slice 1.2; the form itself comes with slice 1.3). The server-side
 * guard runs first: a person without a live personal-data consent at the current wording, or without
 * an AI choice at it, goes to the re-acceptance screen and comes back here. The page then shows the
 * live AI choice with a link to Privacy, never a second tick (§D.2, "One AI choice").
 */
export default async function SubmitPage() {
  const actor = await requirePageActor('/submit');
  if (!hasAuthorRole(actor)) return <Forbidden />;
  const live = await liveConsents(db(), actor);
  if (needsReacceptance(live)) redirect(reacceptPath('/submit'));

  const t = await getTranslations('intake.entry');
  const tp = await getTranslations('privacy.ai');
  const ai = aiReviewValue(live);
  return (
    <>
      <PageHeader title={t('title')} subtitle={t('intro')} />
      <section className="card max-w-xl p-5" aria-labelledby="submit-ai-title" data-testid="submit-entry">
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
      <p className="notice notice-info mt-4 max-w-xl" data-testid="submit-form-next">
        {t('formNext')}
      </p>
    </>
  );
}
