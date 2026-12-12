import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

/** The product mark: the name in a rounded amber tile, as in the prototype. */
export async function ProductMark({ href }: { href: string }) {
  const t = await getTranslations('common');
  return (
    <Link
      href={href}
      className="flex min-h-11 items-center gap-2.5 text-on-ink no-underline hover:text-on-ink"
    >
      <span
        aria-hidden="true"
        className="grid size-9 place-items-center rounded-[10px] bg-amber font-display text-base font-bold text-on-amber"
      >
        {t('appName').slice(0, 1)}
      </span>
      <span className="flex flex-col leading-tight">
        <span className="font-display text-lg font-bold tracking-wide">{t('appName')}</span>
        <span className="hidden text-xs text-on-ink-muted sm:block">{t('appTagline')}</span>
      </span>
    </Link>
  );
}
