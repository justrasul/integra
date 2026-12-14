import { getTranslations } from 'next-intl/server';
import { hasAuthorRole, navItems } from '@/app/_lib/nav';
import { type Actor, canInAnyCompany } from '@/modules/access';
import { CoBrandLockup } from './CoBrandLockup';
import { LanguageSwitcher } from './LanguageSwitcher';
import { LocaleNotice } from './LocaleNotice';
import { NavLinks } from './NavLinks';
import { ProductMark } from './ProductMark';
import { UserMenu } from './UserMenu';

/**
 * Header of the signed-in area: mark, the co-brand lockup beside it on wide screens (a phone has no
 * room for it next to the language and account menus), language, account menu, and below them the
 * navigation filtered by policy.
 */
export async function AppHeader({ actor, showNav = true }: { actor: Actor; showNav?: boolean }) {
  const t = await getTranslations('nav');
  const items = showNav
    ? navItems((action) => canInAnyCompany(actor, action), { author: hasAuthorRole(actor) }).map((item) => ({
        ...item,
        label: t(item.key),
      }))
    : [];
  return (
    <header className="bg-ink-900 text-on-ink print:hidden">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
        <ProductMark href="/home" />
        <CoBrandLockup tone="dark" size="sm" showFrom="xl" className="border-s border-ink-600 py-1 ps-4" />
        {/* The DOM order is the visual order at every width (WCAG 2.4.3): language and account on
            the first row, the navigation on its own row below. */}
        <div className="ms-auto flex items-center gap-2">
          <LanguageSwitcher />
          <UserMenu actor={actor} />
        </div>
        {items.length > 0 ? (
          <div className="w-full">
            <NavLinks items={items} label={t('mainLabel')} />
          </div>
        ) : null}
      </div>
      <LocaleNotice />
    </header>
  );
}
