import type { Metadata } from 'next';
import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { aiReviewValue, reacceptPath } from '@/app/_lib/consent-view';
import { type NavItem, type NavKey, navItems, navPerson } from '@/app/_lib/nav';
import { requirePageActor } from '@/app/_lib/session';
import { PageHeader } from '@/components/PageHeader';
import { type Actor, canInAnyCompany, isStaff, liveConsents, needsReacceptance } from '@/modules/access';
import { db } from '@/platform/db';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('nav');
  return { title: t('home') };
}

async function StaffHome({ actor }: { actor: Actor }) {
  const t = await getTranslations('common.home');
  const tn = await getTranslations('nav');
  const cards = navItems((action) => canInAnyCompany(actor, action), navPerson(actor)).filter(
    (item): item is NavItem & { key: Exclude<NavKey, 'home'> } => item.key !== 'home',
  );
  return (
    <>
      <PageHeader title={t('staffTitle')} subtitle={t('staffIntro')} />
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" data-testid="home-cards">
        {cards.map((card) => (
          <li key={card.key}>
            <Link
              href={card.href}
              className="card flex h-full min-h-32 flex-col gap-2 text-text no-underline hover:border-ink-900 hover:text-text"
              data-testid={`home-card-${card.key}`}
            >
              <span className="font-display text-lg font-bold">{tn(card.key)}</span>
              <span className="text-muted">{t(`cards.${card.key}`)}</span>
            </Link>
          </li>
        ))}
      </ul>
      {cards.length === 0 ? <p className="notice notice-info mt-4">{t('noTools')}</p> : null}
      <p className="notice notice-info mt-6">{t('intakeNext')}</p>
    </>
  );
}

/**
 * The author's start page. The consent lines repeat the live values (tema.live_consents) at the current
 * wording, on any device; an older wording or a withdrawal reads as "not given" with the way back.
 */
async function AuthorHome({ actor }: { actor: Actor }) {
  const t = await getTranslations('common.home');
  const tn = await getTranslations('nav');
  const ta = await getTranslations('auth.ai.notice');
  const live = await liveConsents(db(), actor);
  const ai = aiReviewValue(live);
  const reaccept = needsReacceptance(live);
  return (
    <>
      <PageHeader title={t('authorTitle')} subtitle={t('authorIntro')} />
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="card" aria-labelledby="next-title">
          <h2 id="next-title" className="text-lg font-bold">
            {t('nextTitle')}
          </h2>
          <ol className="mt-3 flex list-decimal flex-col gap-2 ps-5 text-text-2">
            <li>{t('nextStep1')}</li>
            <li>{t('nextStep2')}</li>
            <li>{t('nextStep3')}</li>
          </ol>
          <p className="notice notice-info mt-4">{t('intakeNextAuthor')}</p>
          <p className="mt-4 flex flex-wrap gap-2">
            <Link href="/submit" className="btn btn-primary" data-testid="author-submit-link">
              {tn('submit')}
            </Link>
            <Link href="/cabinet" className="btn btn-secondary" data-testid="author-cabinet-link">
              {tn('cabinet')}
            </Link>
          </p>
        </section>
        <section className="card" aria-labelledby="consent-title" data-testid="author-consent">
          <h2 id="consent-title" className="text-lg font-bold">
            {t('consentTitle')}
          </h2>
          {reaccept && live.acceptedVersion !== null && live.acceptedVersion !== live.textVersion ? (
            <p className="notice notice-warn mt-3" data-testid="author-reaccept">
              {t('reacceptNeeded')}
            </p>
          ) : null}
          <p className="mt-3 text-text-2" data-testid="author-personal-data">
            {live.personalData ? t('consentPersonalData') : t('consentNotRecorded')}
          </p>
          <h3 className="mt-4 font-display font-bold">{ta('title')}</h3>
          {ai === 'off' ? (
            <p className="mt-1 text-text-2" data-testid="author-ai-choice" data-choice="no-ai">
              {t('choiceNoAi')}
            </p>
          ) : ai === 'on' ? (
            <p className="mt-1 text-text-2" data-testid="author-ai-choice" data-choice="ai">
              {t('choiceAi')}
            </p>
          ) : (
            <p className="mt-1 text-text-2" data-testid="author-ai-choice" data-choice="none">
              {t('choiceNotRecorded')}
            </p>
          )}
          <p className="mt-4 flex flex-wrap gap-2">
            {reaccept ? (
              <Link
                href={reacceptPath('/home')}
                className="btn btn-primary"
                data-testid="author-reaccept-link"
              >
                {t('reacceptLink')}
              </Link>
            ) : null}
            <Link href="/cabinet/privacy" className="btn btn-secondary" data-testid="author-privacy-link">
              {t('changeChoice')}
            </Link>
          </p>
        </section>
      </div>
    </>
  );
}

export default async function HomePage() {
  const actor = await requirePageActor('/home');
  return isStaff(actor) ? <StaffHome actor={actor} /> : <AuthorHome actor={actor} />;
}
