import type { RoleCode } from '@/platform/schema';

/** Roles in the order lists show them. Labels: common.roles.<code>. */
export const ROLE_CODES = [
  'author',
  'top_executive',
  'curator',
  'department_member',
  'protocol_office',
  'auditor',
  'finance_confirmer',
] as const satisfies readonly RoleCode[];

/** Roles a deadline can escalate to (staff only). */
export const ESCALATION_ROLES = ROLE_CODES.filter((r) => r !== 'author');

export function isRoleCode(value: unknown): value is (typeof ROLE_CODES)[number] {
  return typeof value === 'string' && (ROLE_CODES as readonly string[]).includes(value);
}
