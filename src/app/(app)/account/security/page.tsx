import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { requireSignedInPage } from '@/app/_lib/session';
import { PageHeader } from '@/components/PageHeader';
import { isStaff, needsSecondFactor } from '@/modules/access';
import { loadMessages } from '@/modules/i18n';
import { PasskeyPanel } from './PasskeyPanel';
import { TwoFactorPanel } from './TwoFactorPanel';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('nav');
  return { title: t('security') };
}

/**
 * Two-step verification and passkeys. Staff without a second factor land here and can use nothing
 * else until they turn it on (ADR 0006); for authors it is optional.
 */
export default async function SecurityPage() {
  const actor = await requireSignedInPage('/account/security');
  const t = await getTranslations();
  const locale = await getLocale();
  const mustSetUp = needsSecondFactor(actor);
  return (
    <NextIntlClientProvider messages={loadMessages(locale, ['common', 'errors', 'nav', 'auth'])}>
      <PageHeader title={t('nav.security')} subtitle={t('auth.security.intro')} />
      {mustSetUp ? (
        <p role="alert" className="notice notice-warn mb-5 max-w-3xl" data-testid="two-factor-required">
          {t('auth.errors.twoFactorRequired')}
        </p>
      ) : null}
      <div className="grid gap-5 lg:grid-cols-2 lg:items-start">
        <TwoFactorPanel enabled={actor.twoFactorEnabled} staff={isStaff(actor)} />
        {mustSetUp ? null : <PasskeyPanel />}
      </div>
    </NextIntlClientProvider>
  );
}
