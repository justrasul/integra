import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { signOutAction } from '@/app/_lib/shell-actions';
import type { Actor } from '@/modules/access';
import { Disclosure } from './Disclosure';

/**
 * Account menu: who is signed in (by role; names come with the people directory), privacy (everyone's
 * own consents and requests), security, sign out.
 */
export async function UserMenu({ actor }: { actor: Actor }) {
  const t = await getTranslations('nav');
  const tc = await getTranslations('common');
  const roles = [...new Set(actor.roles.map((r) => r.role))];
  const roleLabels = roles.map((role) => tc(`roles.${role}`)).join(', ');
  return (
    <Disclosure className="group relative">
      <summary
        data-testid="user-menu"
        className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[12px] border-[1.5px] border-ink-600 px-3 font-semibold text-on-ink hover:border-on-ink-muted [&::-webkit-details-marker]:hidden"
      >
        <span>{t('account')}</span>
        <span aria-hidden="true" className="text-xs transition-transform group-open:rotate-180">
          ▾
        </span>
      </summary>
      <div className="absolute inset-e-0 top-full z-30 mt-2 flex w-64 flex-col gap-2 rounded-[12px] border border-line bg-surface p-3 text-text shadow-lg">
        <p className="text-[0.8125rem] text-muted" data-testid="user-roles">
          {t('signedInAs', { name: roleLabels })}
        </p>
        <Link
          href="/cabinet/privacy"
          className="btn btn-secondary btn-sm justify-start"
          data-testid="user-menu-privacy"
        >
          {t('privacy')}
        </Link>
        <Link href="/account/security" className="btn btn-secondary btn-sm justify-start">
          {t('security')}
        </Link>
        <form action={signOutAction}>
          <button
            type="submit"
            className="btn btn-secondary btn-sm w-full justify-start"
            data-testid="sign-out"
          >
            {t('signOut')}
          </button>
        </form>
      </div>
    </Disclosure>
  );
}
