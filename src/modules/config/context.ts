import { type RoleAction, rolesFor } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { type ActorContext, type Executor, sql } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import type { RoleCode } from '@/platform/schema';

// Small helpers shared by the dictionaries and settings services.

export function actorContext(actor: Actor): ActorContext {
  return { userId: actor.userId, requestId: actor.requestId };
}

/** The root company: the holding. Holding-wide records are authorised and logged against it. */
export async function holdingId(tx: Executor): Promise<string> {
  const r = await sql<{ id: string | null }>`select tema.holding_id()::text as id`.execute(tx);
  const id = r.rows[0]?.id;
  if (!id) throw new Error('the holding (root company) does not exist');
  return id;
}

/** The role under which the actor was authorised for `companyId`, as recorded in the audit entry. */
export function actingRole(actor: Actor, action: RoleAction, companyId: string): RoleCode {
  const allowed = rolesFor(action);
  const grant = actor.roles.find((r) => allowed.includes(r.role) && r.scopeCompanyIds.includes(companyId));
  if (!grant) throw new Error(`${action} was authorised without a granting role`);
  return grant.role;
}

/** An id from a URL or a form: anything but a UUID cannot name a record. */
export function assertId(id: string): void {
  if (!isUuid(id)) throw new DomainError('errors.not_found');
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === '23505';
}
