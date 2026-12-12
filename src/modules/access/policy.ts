import { DomainError } from '@/platform/errors';
import type { RoleCode } from '@/platform/schema';
import type { Actor, ActorRole } from './types';

// The one place where "who may do what" is decided (ADR 0006). Row-level security in the database
// is the backstop for company isolation; this module is the primary check and must be called by
// every server action and service before acting. Keep the matrix in step with the policies in
// db/migrations and with the table-driven tests (tests/access-policy.test.ts).
//
// Staff roles count only while the person has a second factor (ADR 0006: staff must use one); the
// database applies the same rule in tema.actor_role_company_ids. Authors need none.

export const ACTIONS = [
  'dictionary.read',
  'dictionary.write',
  'company.write',
  'config.read',
  'config.propose',
  'config.approve',
  'access_code.issue',
  'access_code.list',
  'access_code.revoke',
  'audit.read',
  'audit.verify',
  'user.read',
  'membership.grant',
  'membership.end',
] as const;

export type Action = (typeof ACTIONS)[number];

const MATRIX: Record<Action, readonly RoleCode[]> = {
  'dictionary.read': [
    'protocol_office',
    'auditor',
    'top_executive',
    'curator',
    'department_member',
    'finance_confirmer',
  ],
  'dictionary.write': ['protocol_office'],
  'company.write': ['protocol_office'],
  'config.read': [
    'protocol_office',
    'auditor',
    'top_executive',
    'curator',
    'department_member',
    'finance_confirmer',
  ],
  'config.propose': ['protocol_office'],
  'config.approve': ['top_executive', 'protocol_office'],
  'access_code.issue': ['protocol_office', 'curator'],
  'access_code.list': ['protocol_office', 'curator', 'auditor'],
  'access_code.revoke': ['protocol_office', 'curator'],
  'audit.read': ['auditor', 'protocol_office', 'top_executive'],
  'audit.verify': ['auditor', 'protocol_office', 'top_executive'],
  'user.read': ['protocol_office', 'auditor', 'top_executive', 'curator'],
  'membership.grant': ['protocol_office'],
  'membership.end': ['protocol_office'],
};

/** Actions where a curator may act only on records they created (resource.ownerId). */
const OWNER_ONLY_FOR: Partial<Record<Action, readonly RoleCode[]>> = {
  'access_code.revoke': ['curator'],
  'access_code.list': ['curator'],
};

export interface Resource {
  /**
   * Company the record belongs to; for holding-wide records, the holding's id. Undefined when the
   * action is not bound to a company. Null fails closed (nobody's scope contains it), so a record
   * whose company was not looked up is never allowed by accident.
   */
  companyId?: string | null;
  /** Creator or owner of the record, for owner-only rules. */
  ownerId?: string | null;
}

export function rolesFor(action: Action): readonly RoleCode[] {
  return MATRIX[action];
}

/** Roles that count for decisions: every role with a second factor, otherwise the author role only. */
export function effectiveRoles(actor: Pick<Actor, 'roles' | 'twoFactorEnabled'>): ActorRole[] {
  return actor.twoFactorEnabled ? actor.roles : actor.roles.filter((r) => r.role === 'author');
}

function isOwnerOnly(action: Action, role: RoleCode): boolean {
  return OWNER_ONLY_FOR[action]?.includes(role) ?? false;
}

function grants(actor: Actor, r: ActorRole, action: Action, resource: Resource): boolean {
  if (!MATRIX[action].includes(r.role)) return false;
  if (resource.companyId === null) return false;
  if (resource.companyId !== undefined && !r.scopeCompanyIds.includes(resource.companyId)) return false;
  if (isOwnerOnly(action, r.role) && resource.ownerId !== undefined && resource.ownerId !== actor.userId) {
    return false;
  }
  return true;
}

/** Single decision: may the actor perform the action on this resource? */
export function can(actor: Actor, action: Action, resource: Resource = {}): boolean {
  return effectiveRoles(actor).some((r) => grants(actor, r, action, resource));
}

/**
 * The role under which the actor performs the action (for the audit entry): a role without the
 * owner-only restriction first, then the role with the highest confidentiality level. Null if none.
 */
export function actingRole(actor: Actor, action: Action, resource: Resource = {}): ActorRole | null {
  const candidates = effectiveRoles(actor).filter((r) => grants(actor, r, action, resource));
  candidates.sort(
    (a, b) =>
      Number(isOwnerOnly(action, a.role)) - Number(isOwnerOnly(action, b.role)) ||
      b.maxConfidentiality - a.maxConfidentiality,
  );
  return candidates[0] ?? null;
}

/**
 * Highest confidentiality level the actor holds for the action in a company, through roles that
 * allow the action and cover the company; 0 if none. Nobody grants or issues above their own level.
 */
export function maxLevelFor(actor: Actor, action: Action, companyId: string): number {
  let level = 0;
  for (const r of effectiveRoles(actor)) {
    if (MATRIX[action].includes(r.role) && r.scopeCompanyIds.includes(companyId)) {
      level = Math.max(level, r.maxConfidentiality);
    }
  }
  return level;
}

export type Scope = { kind: 'none' } | { kind: 'companies'; companyIds: string[]; ownerOnly: boolean };

/**
 * List filter: which companies' records the actor may see or act on for this action. `ownerOnly` is
 * true only when every role that allows the action is owner-only; use companyScope for a per-company
 * answer when roles are mixed.
 */
export function scope(actor: Actor, action: Action): Scope {
  const allowed = MATRIX[action];
  const roles = effectiveRoles(actor).filter((r) => allowed.includes(r.role));
  if (roles.length === 0) return { kind: 'none' };
  const companyIds = [...new Set(roles.flatMap((r) => r.scopeCompanyIds))];
  const ownerOnly = roles.every((r) => isOwnerOnly(action, r.role));
  return { kind: 'companies', companyIds, ownerOnly };
}

/**
 * Per-company list filter: companies where every record is in scope (`all`) and companies where only
 * the actor's own records are (`ownOnly`, never also in `all`).
 */
export function companyScope(actor: Actor, action: Action): { all: string[]; ownOnly: string[] } {
  const all = new Set<string>();
  const own = new Set<string>();
  for (const r of effectiveRoles(actor)) {
    if (!MATRIX[action].includes(r.role)) continue;
    for (const id of r.scopeCompanyIds) (isOwnerOnly(action, r.role) ? own : all).add(id);
  }
  return { all: [...all], ownOnly: [...own].filter((id) => !all.has(id)) };
}

export type ForbiddenReason = 'not_permitted' | 'two_factor_required';

/**
 * The actor may not perform the action. A DomainError, so the caller can show a translated message:
 * `errors.auth.two_factor_required` when a staff role would allow it once the person has a second
 * factor, `errors.forbidden` otherwise. The message names only the action, never the resource.
 */
export class ForbiddenError extends DomainError {
  constructor(
    public readonly action: Action,
    public readonly reason: ForbiddenReason = 'not_permitted',
  ) {
    super(reason === 'two_factor_required' ? 'errors.auth.two_factor_required' : 'errors.forbidden');
    this.name = 'ForbiddenError';
    this.message = `forbidden: ${action}`;
  }
}

/** Throws ForbiddenError unless `can` allows the action. */
export function authorize(actor: Actor, action: Action, resource?: Resource): void {
  if (can(actor, action, resource)) return;
  const withSecondFactor =
    !actor.twoFactorEnabled && can({ ...actor, twoFactorEnabled: true }, action, resource);
  throw new ForbiddenError(action, withSecondFactor ? 'two_factor_required' : 'not_permitted');
}
