import { authorize, authorizeInAnyCompany, companyScope, rolesFor } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import type { RoleCode } from '@/platform/schema';
import { AuditInputError, assertUuid } from './guard';
import { recordRead } from './reads';
import { LIST_MAX_LIMIT } from './settings';

const POSITIVE_INT8 = /^[1-9][0-9]{0,17}$/;

/**
 * Entries about a person's consent and rights requests: read only where the actor reads the rights
 * register (dsr.read: the protocol office and the auditor), as the register itself. The policy
 * entries_app_read_rights (migration 20261214140000) is the backstop.
 */
const RIGHTS_SUBJECT_TYPES = ['consent', 'data_subject_request'];

export interface ListEntriesOptions {
  /** One company's chain, newest first by seq; omitted: every company the actor may read, newest first. */
  companyId?: string;
  limit: number;
  /** Page cursor within one company's chain (requires companyId). */
  beforeSeq?: string;
  /** Page cursor across companies: entries with a smaller id. */
  beforeId?: string;
}

export interface AuditEntrySummary {
  id: string;
  companyId: string;
  seq: string;
  at: Date;
  action: string;
  version: number;
  actorId: string | null;
  actorRole: string | null;
  subjectType: string | null;
  subjectId: string | null;
  before: unknown;
  after: unknown;
  requestId: string | null;
  prevHash: string;
  hash: string;
}

/**
 * Entries for the audit screen, without the stored body text. Authorised by the policy module and
 * filtered by row-level security; consent and rights-request entries only where the actor also reads
 * the rights register (RIGHTS_SUBJECT_TYPES). The view itself is recorded in the reads lane (looking at the log
 * is logged), in the same transaction.
 */
export async function listEntries(
  db: Db,
  actor: Actor,
  opts: ListEntriesOptions,
): Promise<AuditEntrySummary[]> {
  if (!Number.isInteger(opts.limit) || opts.limit < 1 || opts.limit > LIST_MAX_LIMIT) {
    throw new AuditInputError(`listEntries limit must be an integer from 1 to ${LIST_MAX_LIMIT}`);
  }
  if (opts.companyId !== undefined) assertUuid(opts.companyId, 'companyId');
  if (opts.beforeSeq !== undefined) {
    if (opts.companyId === undefined) throw new AuditInputError('listEntries beforeSeq needs a companyId');
    if (!POSITIVE_INT8.test(opts.beforeSeq)) throw new AuditInputError('listEntries beforeSeq must be a seq');
  }
  if (opts.beforeId !== undefined && !POSITIVE_INT8.test(opts.beforeId)) {
    throw new AuditInputError('listEntries beforeId must be an entry id');
  }
  if (opts.companyId === undefined) authorizeInAnyCompany(actor, 'audit.read');
  else authorize(actor, 'audit.read', { companyId: opts.companyId });
  // Without a company, only the companies the actor's audit.read roles cover. Row-level security is
  // the backstop, never the only filter: a membership elsewhere (for example as an author) does not
  // widen what the log shows (review finding security-01).
  const readable = companyScope(actor, 'audit.read').all;
  if (readable.length === 0) return [];
  const rightsReadable = companyScope(actor, 'dsr.read').all;

  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    let query = tx.selectFrom('audit.entries').select([
      // As text under another name: `order by id` must still sort by the bigint column.
      sql<string>`id::text`.as('entry_id'),
      'company_id',
      'seq',
      'at',
      'action',
      'entry_version',
      'actor_id',
      'actor_role',
      'subject_type',
      'subject_id',
      'before',
      'after',
      'request_id',
      'prev_hash',
      'hash',
    ]);
    query =
      opts.companyId !== undefined
        ? query.where('company_id', '=', opts.companyId)
        : query.where('company_id', 'in', readable);
    query = query.where((eb) =>
      eb.or([
        eb('subject_type', 'is', null),
        eb('subject_type', 'not in', RIGHTS_SUBJECT_TYPES),
        ...(rightsReadable.length > 0 ? [eb('company_id', 'in', rightsReadable)] : []),
      ]),
    );
    if (opts.beforeSeq !== undefined) query = query.where('seq', '<', opts.beforeSeq);
    if (opts.beforeId !== undefined) query = query.where(sql<boolean>`id < ${opts.beforeId}::bigint`);
    query = opts.companyId !== undefined ? query.orderBy('seq', 'desc') : query.orderBy('id', 'desc');
    const rows = await query.limit(opts.limit).execute();

    await recordLogView(tx, actor, opts.companyId);

    return rows.map((r) => ({
      id: r.entry_id,
      companyId: r.company_id,
      seq: r.seq,
      at: r.at,
      action: r.action,
      version: r.entry_version,
      actorId: r.actor_id,
      actorRole: r.actor_role,
      subjectType: r.subject_type,
      subjectId: r.subject_id,
      before: r.before,
      after: r.after,
      requestId: r.request_id,
      prevHash: r.prev_hash,
      hash: r.hash,
    }));
  });
}

// One read event per company whose log was shown: the requested company, or else the membership
// companies through which the actor reads the log (each covers its descendants).
async function recordLogView(tx: Tx, actor: Actor, companyId: string | undefined): Promise<void> {
  const allowed = rolesFor('audit.read');
  const grants = actor.roles.filter((r) => allowed.includes(r.role));
  const views = new Map<string, RoleCode>();
  if (companyId !== undefined) {
    const grant = grants.find((r) => r.scopeCompanyIds.includes(companyId));
    if (grant) views.set(companyId, grant.role);
  } else {
    for (const grant of grants) if (!views.has(grant.companyId)) views.set(grant.companyId, grant.role);
  }
  for (const [company, role] of views) {
    await recordRead(tx, {
      companyId: company,
      actorRole: role,
      subjectType: 'audit_log',
      subjectId: company,
      scope: companyId === undefined ? 'subtree' : 'company',
      requestId: actor.requestId ?? null,
    });
  }
}
