import type { RoleAction } from '@/modules/access';

// Main navigation of the signed-in area. An entry is shown only when the person may use the screen
// behind it (policy `canInAnyCompany()`: a role for it in at least one company); the screen checks
// again on the server, so hiding is a courtesy, not the control. The author's own entries (submit a
// topic, their topics, privacy) are shown to people with the author role; everyone reaches Privacy from
// the account menu as well. The routing queue is the protocol office's (slice 1.3): `topic.read` also
// allows authors (their own topics), so the entry needs the protocol-office role as well. The decision
// queue (slice 1.4) is for the roles that decide (topic.decide: curators and the top executive).

export type NavKey =
  | 'home'
  | 'submit'
  | 'cabinet'
  | 'privacy'
  | 'routing'
  | 'decisions'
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
  /** Shown only to a person with the protocol-office role (the routing queue). */
  protocolOffice?: true;
}

/** Who the person is, beyond what the policy allows: the roles that add entries of their own. */
export interface NavPerson {
  author?: boolean;
  protocolOffice?: boolean;
}

const NAV: readonly NavSpec[] = [
  { key: 'home', href: '/home', anyOf: [] },
  { key: 'submit', href: '/submit', anyOf: [], author: true },
  { key: 'cabinet', href: '/cabinet', anyOf: [], author: true },
  { key: 'privacy', href: '/cabinet/privacy', anyOf: [], author: true },
  { key: 'routing', href: '/office/routing', anyOf: ['topic.read'], protocolOffice: true },
  { key: 'decisions', href: '/topics', anyOf: ['topic.decide'] },
  { key: 'dictionaries', href: '/office/dictionaries', anyOf: ['dictionary.read'] },
  { key: 'accessCodes', href: '/office/codes', anyOf: ['access_code.list', 'access_code.issue'] },
  { key: 'requests', href: '/office/requests', anyOf: ['dsr.read'] },
  { key: 'auditLog', href: '/audit', anyOf: ['audit.read'] },
  { key: 'settings', href: '/office/settings', anyOf: ['config.read'] },
];

/** The entries the person may see, in menu order. */
export function navItems(allowed: (action: RoleAction) => boolean, person: NavPerson = {}): NavItem[] {
  return NAV.filter(
    (item) =>
      (item.author !== true || person.author === true) &&
      (item.protocolOffice !== true || person.protocolOffice === true) &&
      (item.anyOf.length === 0 || item.anyOf.some((a) => allowed(a))),
  ).map(({ key, href }) => ({ key, href }));
}

/** True when the person has the author role in some company (the author's own nav entries). */
export function hasAuthorRole(actor: { roles: readonly { role: string }[] }): boolean {
  return actor.roles.some((r) => r.role === 'author');
}

/** The roles that add entries of their own (navItems' second argument). */
export function navPerson(actor: { roles: readonly { role: string }[] }): NavPerson {
  return {
    author: hasAuthorRole(actor),
    protocolOffice: actor.roles.some((r) => r.role === 'protocol_office'),
  };
}

/** True when `pathname` is the entry's page or one of its sub-pages. */
export function isCurrentPath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * The entry to mark as current: the longest href that `pathname` falls under, so that Privacy
 * (/cabinet/privacy) and not My topics (/cabinet) is current on the privacy page.
 */
export function currentHref(pathname: string, hrefs: readonly string[]): string | null {
  let best: string | null = null;
  for (const href of hrefs) {
    if (isCurrentPath(pathname, href) && (best === null || href.length > best.length)) best = href;
  }
  return best;
}
