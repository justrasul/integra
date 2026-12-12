import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import { safeNextPath } from '@/app/_lib/safe-next';
import { currentActor } from '@/app/_lib/session';
import { needsSecondFactor } from '@/modules/access';
import { currentTotp, demoAccounts, demoPassword, isDemo } from '@/modules/demo';
import { loadMessages } from '@/modules/i18n';
import { logger } from '@/platform/logger';
import { type DemoPanelData, SignInForm } from './SignInForm';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('auth.signIn');
  return { title: t('title') };
}

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Demo mode only: the fictional accounts and the one-time code each staff account's app would show now. */
async function demoPanel(): Promise<DemoPanelData | null> {
  if (!isDemo()) return null;
  const tc = await getTranslations('common');
  try {
    const accounts = await demoAccounts();
    const rows = await Promise.all(
      accounts.map(async (a) => {
        let totp: DemoPanelData['accounts'][number]['totp'] = null;
        if (a.staff && a.twoFactorEnabled) {
          try {
            const code = await currentTotp(a.userId);
            totp = { code: code.code, period: code.period, secondsLeft: code.secondsLeft };
          } catch (err) {
            logger.warn({ err, component: 'web' }, 'demo: one-time code unavailable');
          }
        }
        return { key: a.key, email: a.email, role: tc(`roles.${a.role}`), staff: a.staff, totp };
      }),
    );
    return { password: demoPassword(), accounts: rows };
  } catch (err) {
    logger.warn({ err, component: 'web' }, 'demo: accounts unavailable');
    return { password: '', accounts: [] };
  }
}

export default async function SignInPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = safeNextPath(typeof params.next === 'string' ? params.next : undefined);
  const actor = await currentActor();
  if (actor) redirect(needsSecondFactor(actor) ? '/account/security' : next);

  const locale = await getLocale();
  const demo = await demoPanel();
  return (
    <NextIntlClientProvider messages={loadMessages(locale, ['common', 'errors', 'nav', 'auth', 'demo'])}>
      <SignInForm next={next} demo={demo} signedOut={params.signedOut === '1'} />
    </NextIntlClientProvider>
  );
}
