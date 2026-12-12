import { getLocale, getTranslations } from 'next-intl/server';
import { getLocaleInfo, needsReviewNotice } from '@/modules/i18n';

/** Machine-drafted and test locales say so (ADR 0009): the text is not reviewed by a native speaker. */
export async function LocaleNotice() {
  const locale = await getLocale();
  if (!needsReviewNotice(locale)) return null;
  const t = await getTranslations('common.locale.status');
  const pseudo = getLocaleInfo(locale).status === 'pseudo';
  return (
    <p data-testid="locale-notice" className="bg-ink-800 px-4 py-1.5 text-center text-xs text-on-ink-soft">
      {pseudo ? t('pseudo') : t('machineDraft')}
    </p>
  );
}
