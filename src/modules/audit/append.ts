import { type Executor, sql } from '@/platform/db';
import type { RoleCode } from '@/platform/schema';
import { AUDIT_ACTIONS, type AuditAction, isAuditAction } from './actions';
import { canonicalize, type JsonValue } from './canonical';
import { AuditInputError, assertCode, assertNoPersonalData, assertRef, assertUuid } from './guard';

export type AuditActorRole = RoleCode | 'system';

export interface AppendAuditInput {
  /** Chain the entry goes on. Holding-wide events go on the root company (tema.holding_id()). */
  companyId: string;
  action: AuditAction;
  /** Who acted. `{ id: null, role: 'system' }` for jobs; inside withActor the id must be that actor. */
  actor: { id: string | null; role: AuditActorRole | null };
  subject: { type: string; id: string | null };
  /** State before and after the change: IDs, codes, amounts as strings in minor units. */
  before?: JsonValue | null;
  after?: JsonValue | null;
  requestId?: string | null;
}

export interface AppendedEntry {
  entryId: string;
  seq: string;
  hash: string;
}

/**
 * Appends one decisions-lane entry to the company's hash chain, in the caller's transaction: pass the
 * transaction of the action being logged, so that both commit or neither does. Throws
 * AuditInputError on a malformed entry; database refusals (unknown company, actor mismatch) surface
 * as errors from the driver. Either way the caller's transaction must not commit.
 */
export async function appendAudit(tx: Executor, input: AppendAuditInput): Promise<AppendedEntry> {
  const body = buildEntryBody(input);
  const result = await sql<{
    entry_id: string;
    seq: string;
    hash: string;
  }>`select entry_id, seq, hash from audit.append(${body})`.execute(tx);
  const row = result.rows[0];
  if (!row) throw new Error('audit.append returned no row');
  return { entryId: row.entry_id, seq: row.seq, hash: row.hash };
}

/** The canonical body text of an entry (exported for tests and the verifier parity checks). */
export function buildEntryBody(input: AppendAuditInput): string {
  const { action, actor, subject } = input;
  if (typeof action !== 'string' || !isAuditAction(action)) {
    throw new AuditInputError(`audit action ${String(action)} is not in the registry`);
  }
  const spec = AUDIT_ACTIONS[action];
  if (spec.lane !== 'decision') {
    throw new AuditInputError(`audit action ${action} belongs to the reads lane; use recordRead`);
  }
  assertUuid(input.companyId, 'companyId');
  if (actor.id !== null) assertUuid(actor.id, 'actor.id');
  if (actor.role !== null) assertCode(actor.role, 'actor.role');
  assertCode(subject.type, 'subject.type');
  if (subject.id !== null) assertRef(subject.id, 'subject.id');
  const requestId = input.requestId ?? null;
  if (requestId !== null) assertRef(requestId, 'requestId');
  const before = input.before ?? null;
  const after = input.after ?? null;
  assertNoPersonalData(before, 'before');
  assertNoPersonalData(after, 'after');

  return canonicalize({
    v: spec.version,
    company_id: input.companyId,
    action,
    actor_id: actor.id,
    actor_role: actor.role,
    subject_type: subject.type,
    subject_id: subject.id,
    before,
    after,
    request_id: requestId,
  });
}
