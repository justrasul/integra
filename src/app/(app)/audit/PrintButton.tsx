'use client';

import { useTranslations } from 'next-intl';

export function PrintButton() {
  const t = useTranslations('audit.checkpoint');
  return (
    <button type="button" className="btn btn-secondary btn-sm print:hidden" onClick={() => window.print()}>
      {t('print')}
    </button>
  );
}
