import {
  type Actor,
  type ActorRole,
  effectiveRoles,
  ForbiddenError,
  type RoleAction,
} from '@/modules/access';
import type { RoleCode } from '@/platform/schema';

// Which memberships open which read model (docs/plans/stage-1.md §C.2): the Today screen
// (`dashboard.read`: top executive, protocol office) and the registry (`registry.read`: protocol office,
// top executive, auditor). A screen runs under one company: the company of one of those memberships, and
// reads that company and its subsidiaries (the read event's reach is `subtree`).

/** The roles of `dashboard.read`, in the order in which one is named on the read event. */
export const DASHBOARD_ROLES = ['top_executive', 'protocol_office'] as const satisfies readonly RoleCode[];
/** The roles of `registry.read`, in the order in which one is named on the read event. */
export const REGISTRY_ROLES = [
  'protocol_office',
  'top_executive',
  'auditor',
] as const satisfies readonly RoleCode[];

function companiesOf(actor: Actor, roles: readonly RoleCode[]): string[] {
  return [
    ...new Set(
      effectiveRoles(actor)
        .filter((r) => roles.includes(r.role))
        .map((r) => r.companyId),
    ),
  ];
}

/** The companies whose Today screen the actor may open (a top-executive or protocol-office membership). */
export function dashboardCompanies(actor: Actor): string[] {
  return companiesOf(actor, DASHBOARD_ROLES);
}

/** The companies whose registry the actor may open (a protocol-office, top-executive or auditor membership). */
export function registryCompanies(actor: Actor): string[] {
  return companiesOf(actor, REGISTRY_ROLES);
}

/**
 * The actor's memberships in `companyId` among `roles`, in the order of `roles` (the first names the role
 * on the read event). ForbiddenError(action) when there is none: `two_factor_required` when the actor
 * holds one without a second factor, else `not_permitted`.
 */
export function membershipsIn(
  actor: Actor,
  action: RoleAction,
  roles: readonly RoleCode[],
  companyId: string,
): ActorRole[] {
  const held = effectiveRoles(actor)
    .filter((r) => r.companyId === companyId && roles.includes(r.role))
    .sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role));
  if (held.length > 0) return held;
  const withoutSecondFactor =
    !actor.twoFactorEnabled && actor.roles.some((r) => r.companyId === companyId && roles.includes(r.role));
  throw new ForbiddenError(action, withoutSecondFactor ? 'two_factor_required' : 'not_permitted');
}
