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
//
// Stage 1 (docs/plans/stage-1.md §C.1) adds three things on top of the role matrix:
//   1. resource attributes (confidentiality level, curator, business line, department, routed,
//      escalated); an attribute a rule needs that is undefined fails closed, as companyId null does;
//   2. relation predicates per action and role (RELATIONS): grants() needs the matrix role, the company
//      scope, the owner-only rule and every predicate listed for the action and that role;
//   3. self actions (SELF_ACTIONS) that any signed-in person may take on their own record only.
// The mechanism lands before any action uses it: RELATIONS is empty until the slices that add topic
// actions fill it, each with its SQL twin in the RLS policies.

/** Actions decided by the role matrix. */
export const ROLE_ACTIONS = [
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

export type RoleAction = (typeof ROLE_ACTIONS)[number];

/**
 * Actions any signed-in person may take on their own record, whatever roles they hold (§C.1 item 3):
 * allowed only when resource.ownerId is the actor. They need no company scope and no second factor.
 */
export const SELF_ACTIONS = ['consent.grant', 'consent.withdraw', 'dsr.create'] as const;

export type SelfAction = (typeof SELF_ACTIONS)[number];

export const ACTIONS = [...ROLE_ACTIONS, ...SELF_ACTIONS] as const;

export type Action = RoleAction | SelfAction;

export function isSelfAction(action: Action): action is SelfAction {
  return (SELF_ACTIONS as readonly string[]).includes(action);
}

const MATRIX: Record<RoleAction, readonly RoleCode[]> = {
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
const OWNER_ONLY_FOR: Partial<Record<RoleAction, readonly RoleCode[]>> = {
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
  /** Creator or owner of the record, for owner-only rules and self actions. */
  ownerId?: string | null;
  /** Confidentiality level of the record (C1 to C3), compared with the role's maxConfidentiality. */
  confidentiality?: 1 | 2 | 3;
  /** Curator the record is assigned to; null when none is. */
  curatorId?: string | null;
  /** Business line of the record; null when it has none. */
  businessLineId?: string | null;
  /** Department of the record; null when it has none. */
  departmentId?: string | null;
  /** The record has been routed to a company, line or curator. */
  routed?: boolean;
  /** The record is escalated to the top executive. */
  escalated?: boolean;
}

/**
 * A relation rule: a pure function of the actor, the role being tried and the resource. Each one
 * fails closed: an attribute it needs that is undefined (not looked up) gives false.
 */
export type Predicate = (actor: Actor, role: ActorRole, resource: Resource) => boolean;

/** The record's level is at most the role's level. */
export const levelAllowed: Predicate = (_actor, role, resource) =>
  resource.confidentiality !== undefined && resource.confidentiality <= role.maxConfidentiality;

/** The record has been routed (curator, department member). */
export const routedOnly: Predicate = (_actor, _role, resource) => resource.routed === true;

/** The role covers every line (businessLineId null) or exactly the record's line. */
export const inLineScope: Predicate = (_actor, role, resource) =>
  resource.businessLineId !== undefined &&
  (role.businessLineId === null ||
    (resource.businessLineId !== null && resource.businessLineId === role.businessLineId));

/** The role's department is the record's department; a role without a department matches none. */
export const inDepartmentScope: Predicate = (_actor, role, resource) =>
  role.departmentId !== null &&
  resource.departmentId !== undefined &&
  resource.departmentId !== null &&
  resource.departmentId === role.departmentId;

/** The actor is the record's assigned curator. */
export const assignedCurator: Predicate = (actor, _role, resource) =>
  typeof resource.curatorId === 'string' && resource.curatorId === actor.userId;

/** The record is escalated (the top executive deciding). */
export const escalatedOnly: Predicate = (_actor, _role, resource) => resource.escalated === true;

/** At least one of the predicates holds (for example a curator's `assignedCurator` or `inLineScope`). */
export function anyOf(...predicates: readonly Predicate[]): Predicate {
  return (actor, role, resource) => predicates.some((p) => p(actor, role, resource));
}

/** Relation predicates per action and role. Every predicate listed must hold. */
export type RelationTable = Partial<Record<RoleAction, Partial<Record<RoleCode, readonly Predicate[]>>>>;

/**
 * The relations in force. Empty in slice 1.1: no action uses them yet. Each slice that adds a topic
 * action lists its predicates here (§C.2), with the SQL twin in its RLS policies and a row in
 * tests/access-policy-stage1.test.ts.
 */
export const RELATIONS: RelationTable = {};

export function rolesFor(action: RoleAction): readonly RoleCode[] {
  return MATRIX[action];
}

/** Roles that count for decisions: every role with a second factor, otherwise the author role only. */
export function effectiveRoles(actor: Pick<Actor, 'roles' | 'twoFactorEnabled'>): ActorRole[] {
  return actor.twoFactorEnabled ? actor.roles : actor.roles.filter((r) => r.role === 'author');
}

function isOwnerOnly(action: RoleAction, role: RoleCode): boolean {
  return OWNER_ONLY_FOR[action]?.includes(role) ?? false;
}

function grants(
  actor: Actor,
  r: ActorRole,
  action: RoleAction,
  resource: Resource,
  relations: RelationTable,
): boolean {
  if (!MATRIX[action].includes(r.role)) return false;
  if (resource.companyId === null) return false;
  if (resource.companyId !== undefined && !r.scopeCompanyIds.includes(resource.companyId)) return false;
  if (isOwnerOnly(action, r.role) && resource.ownerId !== undefined && resource.ownerId !== actor.userId) {
    return false;
  }
  const predicates = relations[action]?.[r.role] ?? [];
  return predicates.every((p) => p(actor, r, resource));
}

/** A self action: only on the actor's own record, whatever roles they hold. */
function selfAllowed(actor: Actor, resource: Resource): boolean {
  return typeof resource.ownerId === 'string' && resource.ownerId === actor.userId;
}

function decide(actor: Actor, action: Action, resource: Resource, relations: RelationTable): boolean {
  if (isSelfAction(action)) return selfAllowed(actor, resource);
  return effectiveRoles(actor).some((r) => grants(actor, r, action, resource, relations));
}

function pickActingRole(
  actor: Actor,
  action: Action,
  resource: Resource,
  relations: RelationTable,
): ActorRole | null {
  // A self action is taken as the person, not under a role; slice 1.2 records it on the chain §B.1 names.
  if (isSelfAction(action)) return null;
  const candidates = effectiveRoles(actor).filter((r) => grants(actor, r, action, resource, relations));
  candidates.sort(
    (a, b) =>
      Number(isOwnerOnly(action, a.role)) - Number(isOwnerOnly(action, b.role)) ||
      b.maxConfidentiality - a.maxConfidentiality,
  );
  return candidates[0] ?? null;
}

/** Single decision: may the actor perform the action on this resource? */
export function can(actor: Actor, action: Action, resource: Resource = {}): boolean {
  return decide(actor, action, resource, RELATIONS);
}

/**
 * The role under which the actor performs the action (for the audit entry): a role without the
 * owner-only restriction first, then the role with the highest confidentiality level. Null if none,
 * and for a self action, which no role performs.
 */
export function actingRole(actor: Actor, action: Action, resource: Resource = {}): ActorRole | null {
  return pickActingRole(actor, action, resource, RELATIONS);
}

/**
 * The same decision over another relation table: for the tests of the mechanism while RELATIONS is
 * still empty. Application code uses can() and authorize(), which always apply RELATIONS.
 */
export function policyWith(relations: RelationTable): {
  can: (actor: Actor, action: Action, resource?: Resource) => boolean;
  actingRole: (actor: Actor, action: Action, resource?: Resource) => ActorRole | null;
} {
  return {
    can: (actor, action, resource = {}) => decide(actor, action, resource, relations),
    actingRole: (actor, action, resource = {}) => pickActingRole(actor, action, resource, relations),
  };
}

/**
 * Highest confidentiality level the actor holds for the action in a company, through roles that
 * allow the action and cover the company; 0 if none. Nobody grants or issues above their own level.
 */
export function maxLevelFor(actor: Actor, action: RoleAction, companyId: string): number {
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
 * answer when roles are mixed. Relation predicates need a record, so a list filter is an upper bound
 * for an action that has them: row-level security and can() per record narrow it.
 */
export function scope(actor: Actor, action: RoleAction): Scope {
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
export function companyScope(actor: Actor, action: RoleAction): { all: string[]; ownOnly: string[] } {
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
