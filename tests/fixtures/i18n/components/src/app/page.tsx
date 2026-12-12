// Fixture for the hard-coded string scan (tests/i18n-lint.test.ts). Every user-facing literal below
// is deliberate.
import type { ReactNode } from 'react';

declare function t(key: string): string;
declare function Picture(props: { src: string; alt: string }): ReactNode;

export function Page({ ok, count, children }: { ok: boolean; count: number; children?: ReactNode }) {
  return (
    <main title="Main area">
      <h1>Welcome back</h1>
      <p>{t('common.intro')}</p>
      <p>{'Literal child'}</p>
      <p>{ok ? 'Shown when ok' : t('common.no')}</p>
      <p>{count > 0 && `You have ${count} items`}</p>
      <input placeholder="Search topics" aria-label={t('common.search')} />
      <Picture src="/logo.svg" alt="Company logo" />
      <Picture src="/divider.svg" alt="" />
      <button type="button" aria-label={ok ? 'Close dialog' : t('common.open')}>
        ×
      </button>
      <span>TEMA</span> {/* i18n-ignore: product name, never translated */}
      <span>Beta</span> {/* i18n-ignore */}
      {/* i18n-ignore: brand line kept in English by decision */}
      <small>Powered by TEMA</small>
      <span>{count}</span>
      <span>&times; 2 — 10%</span>
      <span className="text-sm">{t('common.done')}</span>
      {children}
    </main>
  );
}
