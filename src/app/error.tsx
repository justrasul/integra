'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';

// Unexpected failures of a page. The message is generic; the digest lets the protocol office find the
// server log entry without showing the error text.
export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  const t = useTranslations();
  const digest =
    error && typeof error === 'object' && typeof (error as { digest?: unknown }).digest === 'string'
      ? (error as { digest: string }).digest
      : null;
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <section role="alert" className="card mx-auto mt-6 max-w-xl" data-testid="error-page">
      <h1 className="text-xl font-bold">{t('common.pages.error.title')}</h1>
      <p className="mt-2 text-text-2">{t('errors.generic')}</p>
      {digest ? <p className="hint mt-2">{t('errors.requestReference', { requestId: digest })}</p> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className="btn btn-primary" onClick={() => retry()}>
          {t('common.actions.retry')}
        </button>
        <Link href="/home" className="btn btn-secondary">
          {t('nav.home')}
        </Link>
      </div>
    </section>
  );
}
