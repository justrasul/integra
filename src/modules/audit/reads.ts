import { type Db, type Executor, sql } from '@/platform/db';
import type { RoleCode } from '@/platform/schema';
import { canonicalize } from './canonical';
import { AuditInputError, assertCode, assertRef, assertScope, assertUuid } from './guard';
import { merkleRootHex } from './hashing';
import { READ_BATCH_MAX_LEAVES, READ_SEAL_LOCK_TIMEOUT } from './settings';

// Reads lane (ADR 0007 §3, §7): who viewed which topic or attachment, when, in which role and scope.
// Views are written cheaply as plain rows and sealed later into Merkle batches by the worker.

export interface RecordReadInput {
  companyId: string;
  /** The role in which the actor views the subject. */
  actorRole: RoleCode | null;
  /** What was viewed: `topic`, `attachment`, `audit_log`, ... */
  subjectType: string;
  subjectId: string;
  /** How the actor reached it, as a code: `company`, `subtree`, `break_glass`, ... */
  scope: string | null;
  requestId?: string | null;
}

/**
 * Records one view in the actor's transaction (open it with withActor). The actor is always the
 * transaction's actor (tema.actor_id()); the database refuses views outside the actor's companies
 * or in a role the actor does not hold. Write it before returning the content, so that a failed
 * write means the content is not shown.
 */
export async function recordRead(tx: Executor, input: RecordReadInput): Promise<void> {
  assertUuid(input.companyId, 'companyId');
  if (input.actorRole !== null) assertCode(input.actorRole, 'actorRole');
  assertCode(input.subjectType, 'subjectType');
  assertRef(input.subjectId, 'subjectId');
  if (input.scope !== null) assertScope(input.scope, 'scope');
  const requestId = input.requestId ?? null;
  if (requestId !== null) assertRef(requestId, 'requestId');

  const result = await sql`
    insert into audit.read_events (company_id, actor_id, actor_role, subject_type, subject_id, scope, request_id)
    select ${input.companyId}::uuid, tema.actor_id(), ${input.actorRole}, ${input.subjectType},
           ${input.subjectId}, ${input.scope}, ${requestId}
     where tema.actor_id() is not null`.execute(tx);
  if (result.numAffectedRows !== 1n) {
    throw new AuditInputError('recordRead needs an actor-bound transaction (withActor)');
  }
}

export interface ReadEventRow {
  id: string;
  company_id: string;
  at_text: string;
  actor_id: string;
  actor_role: string | null;
  subject_type: string;
  subject_id: string;
  scope: string | null;
  request_id: string | null;
}

/**
 * The Merkle leaf data of a read event: canonical JSON of every column, `at` as fixed UTC text with
 * microseconds, the id as a decimal string, plus the leaf format version.
 */
export function readEventLeaf(row: ReadEventRow): string {
  return canonicalize({
    v: 1,
    id: row.id,
    company_id: row.company_id,
    at: row.at_text,
    actor_id: row.actor_id,
    actor_role: row.actor_role,
    subject_type: row.subject_type,
    subject_id: row.subject_id,
    scope: row.scope,
    request_id: row.request_id,
  });
}

export interface SealedReadBatch {
  batchId: string;
  companyId: string;
  firstId: string;
  lastId: string;
  leafCount: number;
  merkleRoot: string;
}

/**
 * Seals every pending read event into Merkle batches, company by company, one short transaction per
 * batch. Runs as the application role without an actor (the worker). A batch whose lock wait times
 * out is left for the next run; the error is thrown so the job can report it.
 */
export async function sealPendingReadBatches(
  db: Db,
  opts: { maxLeaves?: number; lockTimeout?: string } = {},
): Promise<SealedReadBatch[]> {
  const maxLeaves = opts.maxLeaves ?? READ_BATCH_MAX_LEAVES;
  const lockTimeout = opts.lockTimeout ?? READ_SEAL_LOCK_TIMEOUT;
  const pending = await sql<{ company_id: string }>`
    select company_id from audit.unsealed_read_companies()`.execute(db);

  const sealed: SealedReadBatch[] = [];
  for (const { company_id: companyId } of pending.rows) {
    for (;;) {
      const batch = await db.transaction().execute(async (tx) => {
        await sql`select set_config('lock_timeout', ${lockTimeout}, true)`.execute(tx);
        const events = await sql<ReadEventRow>`
          select f.id::text, f.company_id::text, f.at_text, f.actor_id::text, f.actor_role,
                 f.subject_type, f.subject_id, f.scope, f.request_id
            from audit.read_events_to_seal(${companyId}::uuid, ${maxLeaves}::integer) f
           order by f.id`.execute(tx);
        const rows = events.rows;
        const first = rows[0];
        const last = rows[rows.length - 1];
        if (!first || !last) return null;
        const merkleRoot = merkleRootHex(rows.map(readEventLeaf));
        const r = await sql<{ id: string }>`
          select audit.seal_read_batch(${companyId}::uuid, ${first.id}::bigint, ${last.id}::bigint,
                                       ${rows.length}::integer, ${merkleRoot})::text as id`.execute(tx);
        const id = r.rows[0]?.id;
        if (!id) throw new Error('audit.seal_read_batch returned no id');
        return {
          batchId: id,
          companyId,
          firstId: first.id,
          lastId: last.id,
          leafCount: rows.length,
          merkleRoot,
        } satisfies SealedReadBatch;
      });
      if (!batch) break;
      sealed.push(batch);
      if (batch.leafCount < maxLeaves) break;
    }
  }
  return sealed;
}
