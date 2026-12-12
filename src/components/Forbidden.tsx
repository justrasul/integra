import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

/**
 * Shown in place of a page the person may not use. Rendered inline (forbidden() needs the
 * experimental authInterrupts flag, which this project does not enable).
 */
export async function Forbidden() {
  const t = await getTranslations();
  return (
    <section data-testid="forbidden" className="card mx-auto mt-6 max-w-xl" aria-labelledby="forbidden-title">
      <h1 id="forbidden-title" className="text-xl font-bold">
        {t('common.pages.forbidden.title')}
      </h1>
      <p className="mt-2 text-text-2">{t('errors.forbidden')}</p>
      <p className="mt-4">
        <Link href="/home" className="btn btn-secondary">
          {t('nav.home')}
        </Link>
      </p>
    </section>
  );
}
