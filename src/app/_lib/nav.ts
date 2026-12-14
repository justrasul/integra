import type { RoleAction } from '@/modules/access';

// Main navigation of the signed-in area. An entry is shown only when the person may use the screen
// behind it (policy `canInAnyCompany()`: a role for it in at least one company); the screen checks
// again on the server, so hiding is a courtesy, not the control. The author's own entries (submit a
// topic, privacy) are shown to people with the author role; everyone reaches Privacy from the account
// menu as well.

export type NavKey =
  | 'home'
  | 'submit'
  | 'privacy'
  | 'dictionaries'
  | 'accessCodes'
  | 'requests'
  | 'auditLog'
  | 'settings';

export interface NavItem {
  key: NavKey;
  href: string;
}

interface NavSpec extends NavItem {
  /** Shown when any of these actions is allowed; empty means always. */
  anyOf: readonly RoleAction[];
  /** Shown only to a person with the author role (their own topics and choices). */
  author?: true;
}

const NAV: readonly NavSpec[] = [
  { key: 'home', href: '/home', anyOf: [] },
  { key: 'submit', href: '/submit', anyOf: [], author: true },
  { key: 'privacy', href: '/cabinet/privacy', anyOf: [], author: true },
  { key: 'dictionaries', href: '/office/dictionaries', anyOf: ['dictionary.read'] },
  { key: 'accessCodes', href: '/office/codes', anyOf: ['access_code.list', 'access_code.issue'] },
  { key: 'requests', href: '/office/requests', anyOf: ['dsr.read'] },
  { key: 'auditLog', href: '/audit', anyOf: ['audit.read'] },
  { key: 'settings', href: '/office/settings', anyOf: ['config.read'] },
];

/** The entries the person may see, in menu order. */
export function navItems(
  allowed: (action: RoleAction) => boolean,
  person: { author?: boolean } = {},
): NavItem[] {
  return NAV.filter(
    (item) =>
      (item.author !== true || person.author === true) &&
      (item.anyOf.length === 0 || item.anyOf.some((a) => allowed(a))),
  ).map(({ key, href }) => ({ key, href }));
}

/** True when the person has the author role in some company (the author's own nav entries). */
export function hasAuthorRole(actor: { roles: readonly { role: string }[] }): boolean {
  return actor.roles.some((r) => r.role === 'author');
}

/** True when `pathname` is the entry's page or one of its sub-pages. */
export function isCurrentPath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
