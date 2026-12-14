import type { Metadata, Viewport } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import '@/modules/i18n/fonts.css';
import './globals.css';
import { manifestPath } from '@/app/_lib/manifest';
import { DemoBanner } from '@/components/DemoBanner';
import { isDemo } from '@/modules/demo';
import { dir, loadMessages } from '@/modules/i18n';

// Every page depends on the request (session, language cookie), and the environment is read at
// request time, never at build time.
export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('common');
  const locale = await getLocale();
  return {
    title: { default: t('appName'), template: `%s · ${t('appName')}` },
    description: t('appTagline'),
    robots: { index: false, follow: false },
    // The manifest of the request's locale (slice 1.3).
    manifest: manifestPath(locale),
  };
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0a214f',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const t = await getTranslations('common');
  return (
    <html lang={locale} dir={dir(locale)}>
      <body className="flex min-h-dvh flex-col">
        <a href="#main" className="skip-link">
          {t('skipToContent')}
        </a>
        {isDemo() ? <DemoBanner /> : null}
        <NextIntlClientProvider messages={loadMessages(locale, ['common', 'errors', 'nav'])}>
          {children}
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
