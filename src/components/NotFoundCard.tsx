import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

/** "Page not found", without a landmark of its own: the caller decides whether it needs <main>. */
export async function NotFoundCard() {
  const t = await getTranslations();
  return (
    <section className="card mx-auto mt-6 max-w-xl" data-testid="not-found">
      <h1 className="text-xl font-bold">{t('common.pages.notFound.title')}</h1>
      <p className="mt-2 text-text-2">{t('errors.not_found')}</p>
      <p className="mt-4">
        <Link href="/" className="btn btn-secondary">
          {t('nav.home')}
        </Link>
      </p>
    </section>
  );
}
