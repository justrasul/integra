import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations();
  return (
    <main id="main" className="mx-auto w-full max-w-7xl flex-1 px-4 py-6">
      <section className="card mx-auto mt-6 max-w-xl" data-testid="not-found">
        <h1 className="text-xl font-bold">{t('common.pages.notFound.title')}</h1>
        <p className="mt-2 text-text-2">{t('errors.not_found')}</p>
        <p className="mt-4">
          <Link href="/" className="btn btn-secondary">
            {t('nav.home')}
          </Link>
        </p>
      </section>
    </main>
  );
}
