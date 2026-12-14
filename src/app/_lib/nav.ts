import type { RoleAction } from '@/modules/access';

// Main navigation of the signed-in area. An entry is shown only when the person may use the screen
// behind it (policy `canInAnyCompany()`: a role for it in at least one company); the screen checks
// again on the server, so hiding is a courtesy, not the control.

export type NavKey = 'home' | 'dictionaries' | 'accessCodes' | 'auditLog' | 'settings';

export interface NavItem {
  key: NavKey;
  href: string;
}

interface NavSpec extends NavItem {
  /** Shown when any of these actions is allowed; empty means always. */
  anyOf: readonly RoleAction[];
}

const NAV: readonly NavSpec[] = [
  { key: 'home', href: '/home', anyOf: [] },
  { key: 'dictionaries', href: '/office/dictionaries', anyOf: ['dictionary.read'] },
  { key: 'accessCodes', href: '/office/codes', anyOf: ['access_code.list', 'access_code.issue'] },
  { key: 'auditLog', href: '/audit', anyOf: ['audit.read'] },
  { key: 'settings', href: '/office/settings', anyOf: ['config.read'] },
];

/** The entries the person may see, in menu order. */
export function navItems(allowed: (action: RoleAction) => boolean): NavItem[] {
  return NAV.filter((item) => item.anyOf.length === 0 || item.anyOf.some((a) => allowed(a))).map(
    ({ key, href }) => ({ key, href }),
  );
}

/** True when `pathname` is the entry's page or one of its sub-pages. */
export function isCurrentPath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
