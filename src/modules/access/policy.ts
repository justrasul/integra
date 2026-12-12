import type { RoleCode } from '@/platform/schema';
import type { Actor } from './types';

// The one place where "who may do what" is decided (ADR 0006). Row-level security in the database
// is the backstop for company isolation; this module is the primary check and must be called by
// every server action and service before acting. Keep the matrix in step with the policies in
// db/migrations and with the table-driven tests.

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
  /** Company the record belongs to; null for holding-wide records; undefined when not company-bound. */
  companyId?: string | null;
  /** Creator or owner of the record, for owner-only rules. */
  ownerId?: string | null;
}

export function rolesFor(action: Action): readonly RoleCode[] {
  return MATRIX[action];
}

/** Single decision: may the actor perform the action on this resource? */
export function can(actor: Actor, action: Action, resource: Resource = {}): boolean {
  const allowed = MATRIX[action];
  return actor.roles.some((r) => {
    if (!allowed.includes(r.role)) return false;
    if (resource.companyId && !r.scopeCompanyIds.includes(resource.companyId)) return false;
    const ownerOnly = OWNER_ONLY_FOR[action]?.includes(r.role) ?? false;
    if (ownerOnly && resource.ownerId !== undefined && resource.ownerId !== actor.userId) return false;
    return true;
  });
}

export type Scope = { kind: 'none' } | { kind: 'companies'; companyIds: string[]; ownerOnly: boolean };

/** List filter: which companies' records the actor may see or act on for this action. */
export function scope(actor: Actor, action: Action): Scope {
  const allowed = MATRIX[action];
  const roles = actor.roles.filter((r) => allowed.includes(r.role));
  if (roles.length === 0) return { kind: 'none' };
  const companyIds = [...new Set(roles.flatMap((r) => r.scopeCompanyIds))];
  const ownerOnly = roles.every((r) => OWNER_ONLY_FOR[action]?.includes(r.role) ?? false);
  return { kind: 'companies', companyIds, ownerOnly };
}

export class ForbiddenError extends Error {
  constructor(public readonly action: Action) {
    super(`forbidden: ${action}`);
    this.name = 'ForbiddenError';
  }
}

/** Throws ForbiddenError unless `can` allows the action. */
export function authorize(actor: Actor, action: Action, resource?: Resource): void {
  if (!can(actor, action, resource)) throw new ForbiddenError(action);
}
