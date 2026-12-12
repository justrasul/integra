import { getTranslations } from 'next-intl/server';

/** Shown on every page in demo mode: the data is fictional and real personal data must not be entered. */
export async function DemoBanner() {
  const t = await getTranslations('demo');
  return (
    <div
      data-testid="demo-banner"
      className="bg-amber px-4 py-2 text-center text-[0.8125rem] font-semibold leading-5 text-on-amber"
    >
      <span>{t('banner')}</span> <span>{t('modeOn')}</span>
    </div>
  );
}
