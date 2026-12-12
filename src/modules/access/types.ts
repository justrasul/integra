import type { RoleCode } from '@/platform/schema';

/** One active membership of the actor, with the companies it covers (its company and descendants). */
export interface ActorRole {
  role: RoleCode;
  companyId: string;
  businessLineId: string | null;
  departmentId: string | null;
  maxConfidentiality: number;
  /** The membership's company and all of its descendants. */
  scopeCompanyIds: string[];
}

/** The signed-in person on whose behalf a request runs. Built by the access module per request. */
export interface Actor {
  userId: string;
  kind: 'external' | 'employee';
  locale: string;
  twoFactorEnabled: boolean;
  roles: ActorRole[];
  /** Union of all roles' scopes. */
  companyIds: string[];
  requestId?: string;
}

/** Staff are everyone with a role other than author. Staff must use a second factor. */
export function isStaff(actor: Pick<Actor, 'roles'>): boolean {
  return actor.roles.some((r) => r.role !== 'author');
}
