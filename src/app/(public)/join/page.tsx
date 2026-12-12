import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { currentActor } from '@/app/_lib/session';
import { ACCESS_DEFAULTS } from '@/modules/access';
import { loadMessages } from '@/modules/i18n';
import { JoinForm } from './JoinForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.join');
  return { title: t('title') };
}

export default async function JoinPage() {
  if (await currentActor()) redirect('/home');
  const locale = await getLocale();
  return (
    <NextIntlClientProvider messages={loadMessages(locale, ['common', 'errors', 'nav', 'auth'])}>
      <JoinForm
        minPassword={ACCESS_DEFAULTS.passwordMinLength}
        maxPassword={ACCESS_DEFAULTS.passwordMaxLength}
      />
    </NextIntlClientProvider>
  );
}
