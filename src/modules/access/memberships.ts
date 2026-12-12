import { appendAudit } from '@/modules/audit';
import { type Db, sql, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { isUuid } from '@/platform/ids';
import type { RoleCode } from '@/platform/schema';
import { actingRole, authorize, maxLevelFor } from './policy';
import type { Actor } from './types';

// Granting and ending roles (ADR 0006): the protocol office of a company, never for oneself, never
// above one's own confidentiality level. Memberships are ended, never edited or deleted.

const ROLE_CODES: readonly RoleCode[] = [
  'author',
  'top_executive',
  'curator',
  'department_member',
  'protocol_office',
  'auditor',
  'finance_confirmer',
];

export interface GrantMembershipInput {
  userId: string;
  role: RoleCode;
  companyId: string;
  businessLineId?: string | null;
  departmentId?: string | null;
  /** 1–3, default 1, at most the granter's own level in the company. */
  maxConfidentiality?: number;
}

function fieldError(field: string, code: string): DomainError {
  return new DomainError(code, { field });
}

/** The same role in the same scope is already open (unique index memberships_one_open). */
function alreadyOpen(error: unknown): DomainError | null {
  const e = error as { code?: unknown; constraint?: unknown };
  if (e.code !== '23505' || e.constraint !== 'memberships_one_open') return null;
  return fieldError('role', 'errors.access.membership_exists');
}

/** A reference that does not exist (PostgreSQL foreign_key_violation) as a field error. */
function missingReference(error: unknown): DomainError | null {
  const e = error as { code?: unknown; constraint?: unknown };
  if (e.code !== '23503') return null;
  const constraint = typeof e.constraint === 'string' ? e.constraint : '';
  if (constraint.includes('business_line')) return fieldError('businessLineId', 'errors.not_found');
  if (constraint.includes('department')) return fieldError('departmentId', 'errors.not_found');
  if (constraint.includes('user_id')) return fieldError('userId', 'errors.not_found');
  if (constraint.includes('role_code')) return fieldError('role', 'errors.not_found');
  return fieldError('companyId', 'errors.not_found');
}

export async function grantMembership(
  db: Db,
  actor: Actor,
  input: GrantMembershipInput,
): Promise<{ id: string }> {
  if (!isUuid(input.userId)) throw fieldError('userId', 'errors.field.invalid_format');
  if (!isUuid(input.companyId)) throw fieldError('companyId', 'errors.field.invalid_format');
  if (!ROLE_CODES.includes(input.role)) throw fieldError('role', 'errors.field.invalid_format');
  const businessLineId = input.businessLineId ?? null;
  const departmentId = input.departmentId ?? null;
  if (businessLineId !== null && !isUuid(businessLineId))
    throw fieldError('businessLineId', 'errors.field.invalid_format');
  if (departmentId !== null && !isUuid(departmentId))
    throw fieldError('departmentId', 'errors.field.invalid_format');
  const level = input.maxConfidentiality ?? 1;
  if (!Number.isInteger(level) || level < 1 || level > 3)
    throw fieldError('maxConfidentiality', 'errors.field.out_of_range');

  authorize(actor, 'membership.grant', { companyId: input.companyId });
  if (input.userId === actor.userId) throw fieldError('userId', 'errors.access.own_membership');
  if (level > maxLevelFor(actor, 'membership.grant', input.companyId)) {
    throw fieldError('maxConfidentiality', 'errors.access.level_too_high');
  }
  const role = actingRole(actor, 'membership.grant', { companyId: input.companyId });

  return withActor(db, { userId: actor.userId }, async (tx) => {
    const row = await tx
      .insertInto('tema.memberships')
      .values({
        user_id: input.userId,
        role_code: input.role,
        company_id: input.companyId,
        business_line_id: businessLineId,
        department_id: departmentId,
        max_confidentiality: level,
        valid_to: null,
        granted_by: actor.userId,
      })
      .returning(['id'])
      .executeTakeFirstOrThrow()
      .catch((error: unknown) => {
        throw alreadyOpen(error) ?? missingReference(error) ?? error;
      });
    await appendAudit(tx, {
      companyId: input.companyId,
      action: 'membership.granted',
      actor: { id: actor.userId, role: role?.role ?? null },
      subject: { type: 'membership', id: row.id },
      after: {
        user_id: input.userId,
        role: input.role,
        company_id: input.companyId,
        business_line_id: businessLineId,
        department_id: departmentId,
        max_confidentiality: level,
        granted_by: actor.userId,
      },
      requestId: actor.requestId ?? null,
    });
    return { id: row.id };
  });
}

export async function endMembership(db: Db, actor: Actor, membershipId: string): Promise<void> {
  if (!isUuid(membershipId)) throw new DomainError('errors.not_found');
  await withActor(db, { userId: actor.userId }, async (tx) => {
    // No row lock here: staff who may read but not end a membership get a clean ForbiddenError (a
    // locking read would hide the row from them). The update below only ends an open membership.
    const m = await tx
      .selectFrom('tema.memberships')
      .select(['id', 'user_id', 'company_id', 'valid_to'])
      .where('id', '=', membershipId)
      .executeTakeFirst();
    if (!m) throw new DomainError('errors.not_found');
    authorize(actor, 'membership.end', { companyId: m.company_id });
    if (m.user_id === actor.userId) throw fieldError('membershipId', 'errors.access.own_membership');
    if (m.valid_to !== null && m.valid_to <= new Date())
      throw new ConflictError('errors.access.membership_already_ended');
    const role = actingRole(actor, 'membership.end', { companyId: m.company_id });
    const ended = await tx
      .updateTable('tema.memberships')
      .set({ valid_to: sql<Date>`now()` })
      .where('id', '=', m.id)
      .where('valid_to', 'is', null)
      .returning(['valid_to'])
      .executeTakeFirst();
    if (!ended?.valid_to) throw new ConflictError('errors.access.membership_already_ended');
    await appendAudit(tx, {
      companyId: m.company_id,
      action: 'membership.ended',
      actor: { id: actor.userId, role: role?.role ?? null },
      subject: { type: 'membership', id: m.id },
      before: { valid_to: null },
      after: { valid_to: ended.valid_to.toISOString() },
      requestId: actor.requestId ?? null,
    });
  });
}
