import { getTranslations } from 'next-intl/server';
import { navItems } from '@/app/_lib/nav';
import { type Actor, can } from '@/modules/access';
import { CoBrandLockup } from './CoBrandLockup';
import { LanguageSwitcher } from './LanguageSwitcher';
import { LocaleNotice } from './LocaleNotice';
import { NavLinks } from './NavLinks';
import { ProductMark } from './ProductMark';
import { UserMenu } from './UserMenu';

/**
 * Header of the signed-in area: mark, the co-brand lockup beside it on wide screens (a phone has no
 * room for it next to the language and account menus), navigation filtered by policy, language,
 * account menu.
 */
export async function AppHeader({ actor, showNav = true }: { actor: Actor; showNav?: boolean }) {
  const t = await getTranslations('nav');
  const items = showNav
    ? navItems((action) => can(actor, action)).map((item) => ({ ...item, label: t(item.key) }))
    : [];
  return (
    <header className="bg-ink-900 text-on-ink print:hidden">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <ProductMark href="/home" />
        <CoBrandLockup tone="dark" size="sm" showFrom="xl" className="border-s border-ink-600 py-1 ps-4" />
        <div className="order-3 w-full lg:order-2 lg:w-auto lg:flex-1">
          {items.length > 0 ? <NavLinks items={items} label={t('mainLabel')} /> : null}
        </div>
        <div className="order-2 ms-auto flex items-center gap-2 lg:order-3">
          <LanguageSwitcher />
          <UserMenu actor={actor} />
        </div>
      </div>
      <LocaleNotice />
    </header>
  );
}
