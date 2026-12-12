import { getLocale, getTranslations } from 'next-intl/server';
import { setLocaleAction } from '@/app/_lib/shell-actions';
import { listLocales } from '@/modules/i18n';
import { Disclosure } from './Disclosure';

/**
 * Language choice: English, Russian and Kazakh; the test locales en-XA and ar-XB outside production
 * only (listLocales hides them). A disclosure keeps the header compact on phones; each choice is a
 * submit button, so it works without JavaScript.
 */
export async function LanguageSwitcher({ tone = 'dark' }: { tone?: 'dark' | 'light' }) {
  const locale = await getLocale();
  const t = await getTranslations('common.locale');
  const locales = listLocales();
  const current = locales.find((l) => l.tag === locale);
  const summaryTone =
    tone === 'dark'
      ? 'border-ink-600 text-on-ink hover:border-on-ink-muted'
      : 'border-field text-text hover:border-ink-900 bg-surface';
  return (
    <Disclosure className="group relative">
      <summary
        data-testid="language-switcher"
        className={`flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[12px] border-[1.5px] px-3 font-semibold [&::-webkit-details-marker]:hidden ${summaryTone}`}
      >
        <span className="sr-only">{t('switcherLabel')}: </span>
        <span lang={current?.tag}>{current?.nativeName ?? locale}</span>
        <span aria-hidden="true" className="text-xs transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <form
        action={setLocaleAction}
        className="absolute inset-e-0 top-full z-30 mt-2 flex min-w-48 flex-col gap-1 rounded-[12px] border border-line bg-surface p-2 shadow-lg"
      >
        <p className="px-2 pb-1 text-xs font-semibold text-muted">{t('switcherLabel')}</p>
        {locales.map((l) => (
          <button
            key={l.tag}
            type="submit"
            name="locale"
            value={l.tag}
            lang={l.tag}
            dir={l.dir}
            aria-pressed={l.tag === locale}
            data-testid={`locale-${l.tag}`}
            className="flex min-h-11 items-center justify-between gap-3 rounded-[10px] px-3 text-start text-[0.9375rem] text-text hover:bg-canvas aria-pressed:bg-ink-900 aria-pressed:text-on-ink"
          >
            <span>{l.nativeName}</span>
            <span className="mono text-xs opacity-70">{l.tag}</span>
          </button>
        ))}
      </form>
    </Disclosure>
  );
}
