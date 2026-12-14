import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { crossBorderTickVisible } from '@/app/_lib/consent-view';
import { currentActor } from '@/app/_lib/session';
import { ACCESS_DEFAULTS, consentDraftNotices } from '@/modules/access';
import { getAiSwitches } from '@/modules/config';
import { loadMessages } from '@/modules/i18n';
import { db } from '@/platform/db';
import { JoinForm } from './JoinForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.join');
  return { title: t('title') };
}

export default async function JoinPage() {
  if (await currentActor()) redirect('/home');
  const locale = await getLocale();
  // The join form records personal data and the AI choice only (tema.consume_access_code). While the
  // foreign path is off it says "Nothing is sent abroad"; when it is on, the optional cross-border
  // consent is given afterwards in Cabinet → Privacy, so the form shows no tick it cannot record.
  const foreignOn = crossBorderTickVisible(await getAiSwitches(db()));
  return (
    <NextIntlClientProvider messages={loadMessages(locale, ['common', 'errors', 'nav', 'auth', 'privacy'])}>
      <JoinForm
        minPassword={ACCESS_DEFAULTS.passwordMinLength}
        maxPassword={ACCESS_DEFAULTS.passwordMaxLength}
        notices={consentDraftNotices(locale)}
        crossBorder={foreignOn ? 'none' : 'nothing_abroad'}
      />
    </NextIntlClientProvider>
  );
}
