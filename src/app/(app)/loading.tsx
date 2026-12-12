import { getTranslations } from 'next-intl/server';

export default async function Loading() {
  const t = await getTranslations('common.state');
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 py-10 text-muted">
      <span
        aria-hidden="true"
        className="size-5 animate-spin rounded-full border-2 border-line border-t-ink-900 motion-reduce:animate-none"
      />
      <span>{t('loading')}</span>
    </div>
  );
}
