import { type Db, sql, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import type { RoleCode } from '@/platform/schema';
import { requestIdFrom } from './auth-audit';
import type { Actor, ActorRole } from './types';
import { isStaff } from './types';

// Who is acting: built per request from the session and the person's active memberships. The
// database derives the same scope from tema.actor_id(), so a bug here cannot widen access (RLS
// backstop); it can only narrow what the policy module allows.

/**
 * The actor for a user, or null if the user does not exist or is not active. Reads run as the
 * application role bound to the user, so row-level security applies to this lookup too.
 */
export async function loadActor(db: Db, userId: string, requestId?: string): Promise<Actor | null> {
  if (!isUuid(userId)) return null;
  return withActor(db, { userId, ...(requestId ? { requestId } : {}) }, async (tx) => {
    const user = await tx
      .selectFrom('tema.users')
      .select(['id', 'kind', 'locale', 'status', 'two_factor_enabled'])
      .where('id', '=', userId)
      .executeTakeFirst();
    if (!user || user.status !== 'active') return null;

    const rows = await sql<{
      role_code: RoleCode;
      company_id: string;
      business_line_id: string | null;
      department_id: string | null;
      max_confidentiality: number;
      scope_company_ids: string[];
    }>`
      with recursive memberships as (
        select m.id, m.role_code, m.company_id, m.business_line_id, m.department_id, m.max_confidentiality
          from tema.memberships m
         where m.user_id = ${userId}
           and m.valid_from <= now() and (m.valid_to is null or m.valid_to > now())
      ), scope(membership_id, company_id) as (
        select id, company_id from memberships
        union
        select s.membership_id, c.id from tema.companies c join scope s on c.parent_id = s.company_id
      )
      select m.role_code, m.company_id, m.business_line_id, m.department_id, m.max_confidentiality,
             array_agg(distinct s.company_id order by s.company_id) as scope_company_ids
        from memberships m join scope s on s.membership_id = m.id
       group by m.id, m.role_code, m.company_id, m.business_line_id, m.department_id, m.max_confidentiality
       order by m.role_code, m.company_id
    `.execute(tx);

    const roles: ActorRole[] = rows.rows.map((r) => ({
      role: r.role_code,
      companyId: r.company_id,
      businessLineId: r.business_line_id,
      departmentId: r.department_id,
      maxConfidentiality: Number(r.max_confidentiality),
      scopeCompanyIds: r.scope_company_ids,
    }));
    const actor: Actor = {
      userId,
      kind: user.kind,
      locale: user.locale,
      twoFactorEnabled: user.two_factor_enabled,
      roles,
      companyIds: [...new Set(roles.flatMap((r) => r.scopeCompanyIds))].sort(),
    };
    if (requestId) actor.requestId = requestId;
    return actor;
  });
}

/** Why a request may not proceed, for the web layer to choose where to send the person. */
export type AccessDeniedReason = 'sign_in_required' | 'two_factor_required' | 'staff_only';

const DENIED_CODES: Record<AccessDeniedReason, string> = {
  sign_in_required: 'errors.auth.sign_in_required',
  two_factor_required: 'errors.auth.two_factor_required',
  staff_only: 'errors.forbidden',
};

/**
 * Thrown by the require* helpers. `reason` is machine-readable: sign_in_required → sign-in page,
 * two_factor_required → second-factor setup (the only place a staff member without one may go),
 * staff_only → forbidden. `code` is the message key for the person.
 */
export class AccessDeniedError extends DomainError {
  constructor(public readonly reason: AccessDeniedReason) {
    super(DENIED_CODES[reason]);
    this.name = 'AccessDeniedError';
  }
}

export function isAccessDeniedError(e: unknown): e is AccessDeniedError {
  return e instanceof AccessDeniedError;
}

/** What the session helpers need: the authentication API and the application database. */
export interface SessionDeps {
  auth: { api: { getSession(input: { headers: Headers }): Promise<{ user: { id: string } } | null> } };
  db: Db;
}

/** The signed-in actor for the request headers, or null when nobody is signed in (or blocked). */
export async function getSessionActor(headers: Headers, deps: SessionDeps): Promise<Actor | null> {
  const session = await deps.auth.api.getSession({ headers });
  if (!session) return null;
  return loadActor(deps.db, session.user.id, requestIdFrom(headers) ?? undefined);
}

/** A staff member without a second factor may only set one up. */
export function needsSecondFactor(actor: Actor): boolean {
  return isStaff(actor) && !actor.twoFactorEnabled;
}

/** Signed in, nothing more (the second-factor setup page uses this). */
export async function requireSignedIn(headers: Headers, deps: SessionDeps): Promise<Actor> {
  const actor = await getSessionActor(headers, deps);
  if (!actor) throw new AccessDeniedError('sign_in_required');
  return actor;
}

/** Signed in, and a staff member has a second factor. Every page and action but the setup uses this. */
export async function requireActor(headers: Headers, deps: SessionDeps): Promise<Actor> {
  const actor = await requireSignedIn(headers, deps);
  if (needsSecondFactor(actor)) throw new AccessDeniedError('two_factor_required');
  return actor;
}

/** A staff member with a second factor (office screens). */
export async function requireStaffWith2FA(headers: Headers, deps: SessionDeps): Promise<Actor> {
  const actor = await requireSignedIn(headers, deps);
  if (!isStaff(actor)) throw new AccessDeniedError('staff_only');
  if (!actor.twoFactorEnabled) throw new AccessDeniedError('two_factor_required');
  return actor;
}
