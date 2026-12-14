// Cells of the audit table. Role and record type come from the catalogs; the short id stays as it is
// (an identifier, not text). An entry without a role (sign-in, sign-out, a language change) shows the
// id alone, without a separator hanging in front of it.

/** The record types that entries name (audit.subjects.* in the catalogs). */
export const AUDIT_SUBJECT_TYPES = [
  'user',
  'consent',
  'membership',
  'access_code',
  'seed',
  'config_version',
  'audit_log',
  'audit_anchor',
  'topic',
  'company',
  'business_line',
  'department',
  'rejection_reason',
  'stage',
  'sla',
  'data_subject_request',
  'dsr_register',
  'submission',
  'routing_queue',
  'content_text',
  'conflict_declaration',
  'escalation',
  'decision_queue',
] as const;

/** Joins the non-empty parts of a cell with a middle dot. */
export function cellText(...parts: (string | null | undefined)[]): string {
  return parts.filter((p): p is string => typeof p === 'string' && p.length > 0).join(' · ');
}

/** The reader's word for a record type; an unknown type (a newer entry) shows its code. */
export function subjectTypeLabel<K extends string>(
  type: string,
  known: (key: string) => key is K,
  translate: (key: K) => string,
): string {
  const key = `audit.subjects.${type}`;
  return known(key) ? translate(key) : type;
}
