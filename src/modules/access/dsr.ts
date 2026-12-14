import { appendAudit, dsrClosedBody, dsrReceivedBody, recordView } from '@/modules/audit';
import { type Db, sql, withActor } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import type { DsrKind, DsrStatus } from '@/platform/schema';
import { actingRole, authorize, effectiveRoles } from './policy';
import type { Actor } from './types';

// The register of data-subject requests (docs/plans/stage-1.md §B.1, slice 1.2). A person files a request
// for a copy of their data (access), an objection or an explanation; the protocol office answers or
// refuses it. Withdrawal requests are not filed here: withdrawConsent (consent.ts) enters and answers them
// in the transaction that withdraws the consent.
//
// The database sets the chain company (tema.self_chain_company), the times, the state and the due date
// (dataSubjectRequests.responseDays, null while the lawyers have not set it: the screen says "Due date not
// set — legal input pending"). Status moves once, open -> answered | refused, by someone other than the
// requester (tema.data_subject_requests_forward_only). Each change is logged in its transaction; each
// staff read of the register or of one request is a read event (§F.0.2) written before the rows return.

/** Kinds a person files themselves; withdrawal comes from withdrawConsent. */
export const FILED_DSR_KINDS = ['access', 'objection', 'explanation'] as const;
export type FiledDsrKind = (typeof FILED_DSR_KINDS)[number];

export interface DsrSummary {
  id: string;
  userId: string;
  /** The chain and scope company (§B.1). */
  companyId: string;
  kind: DsrKind;
  status: DsrStatus;
  /** For a withdrawal: the consent withdrawn. */
  consentId: string | null;
  receivedAt: Date;
  /** Null while dataSubjectRequests.responseDays is not set (legal input pending), and for withdrawals. */
  dueAt: Date | null;
  answeredAt: Date | null;
  /** Null for a withdrawal, which the system answers at once. */
  answeredBy: string | null;
}

const COLUMNS = [
  'id',
  'user_id',
  'company_id',
  'kind',
  'status',
  'consent_id',
  'received_at',
  'due_at',
  'answered_at',
  'answered_by',
] as const;

type Row = {
  id: string;
  user_id: string;
  company_id: string;
  kind: DsrKind;
  status: DsrStatus;
  consent_id: string | null;
  received_at: Date;
  due_at: Date | null;
  answered_at: Date | null;
  answered_by: string | null;
};

function summary(r: Row): DsrSummary {
  return {
    id: r.id,
    userId: r.user_id,
    companyId: r.company_id,
    kind: r.kind,
    status: r.status,
    consentId: r.consent_id,
    receivedAt: r.received_at,
    dueAt: r.due_at,
    answeredAt: r.answered_at,
    answeredBy: r.answered_by,
  };
}

/**
 * Files a request of the actor's own (self action dsr.create): access, objection or explanation. Logged
 * as dsr.received on the chain of §B.1. Errors: errors.field.invalid_format (field kind).
 */
export async function createDsr(db: Db, actor: Actor, input: { kind: FiledDsrKind }): Promise<DsrSummary> {
  authorize(actor, 'dsr.create', { ownerId: actor.userId });
  if (!(FILED_DSR_KINDS as readonly string[]).includes(input.kind)) {
    throw new DomainError('errors.field.invalid_format', { field: 'kind' });
  }
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const row = (await tx
      .insertInto('tema.data_subject_requests')
      .values({ user_id: actor.userId, kind: input.kind, consent_id: null })
      .returning(COLUMNS)
      .executeTakeFirstOrThrow()) as Row;
    await appendAudit(tx, {
      companyId: row.company_id,
      ...dsrReceivedBody({ requestId: row.id, kind: row.kind, dueAt: row.due_at }),
      actor: { id: actor.userId, role: null },
      requestId: actor.requestId ?? null,
    });
    return summary(row);
  });
}

/** The actor's own requests, newest first (row-level security: own rows). Own records: no read event. */
export async function listOwnDsr(db: Db, actor: Actor): Promise<DsrSummary[]> {
  const rows = await withActor(db, { userId: actor.userId, requestId: actor.requestId }, (tx) =>
    tx
      .selectFrom('tema.data_subject_requests')
      .select(COLUMNS)
      .where('user_id', '=', actor.userId)
      .orderBy('received_at', 'desc')
      .orderBy('id', 'desc')
      .execute(),
  );
  return (rows as Row[]).map(summary);
}

/**
 * Companies whose register the actor may open (dsr.read: protocol office and auditor, with a second
 * factor): the company of each such membership. A screen passes one of them to listDsrRegister.
 */
export function dsrRegisterCompanies(actor: Actor): string[] {
  const allowed = new Set(['protocol_office', 'auditor']);
  return [
    ...new Set(
      effectiveRoles(actor)
        .filter((r) => allowed.has(r.role))
        .map((r) => r.companyId),
    ),
  ];
}

export interface ListDsrRegisterOptions {
  /** The scope: this company and its subsidiaries. */
  companyId: string;
  status?: DsrStatus;
  limit?: number;
}

/** Largest page of the register. */
export const DSR_LIST_MAX_LIMIT = 200;

/**
 * Office → Requests: the requests of a company and its subsidiaries, newest first. Records one read
 * event (dsr.register_viewed, scope list:subtree) for the company before returning. Errors: ForbiddenError.
 */
export async function listDsrRegister(
  db: Db,
  actor: Actor,
  options: ListDsrRegisterOptions,
): Promise<DsrSummary[]> {
  const resource = { companyId: options.companyId };
  authorize(actor, 'dsr.read', resource);
  const role = actingRole(actor, 'dsr.read', resource);
  if (!role) throw new Error('unreachable: authorised without a role');
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 50)), DSR_LIST_MAX_LIMIT);
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    await recordView(
      tx,
      'dsr.register_viewed',
      {
        companyId: options.companyId,
        id: options.companyId,
        actorRole: role.role,
        requestId: actor.requestId,
      },
      'subtree',
    );
    let query = tx
      .selectFrom('tema.data_subject_requests')
      .select(COLUMNS)
      .where(
        sql<boolean>`company_id in (with recursive sub(id, depth) as (
            select ${options.companyId}::uuid, 0
            union all
            select c.id, s.depth + 1 from tema.companies c join sub s on c.parent_id = s.id where s.depth < 64)
          select id from sub)`,
      );
    if (options.status) query = query.where('status', '=', options.status);
    const rows = await query.orderBy('received_at', 'desc').orderBy('id', 'desc').limit(limit).execute();
    return (rows as Row[]).map(summary);
  });
}

/**
 * One request, for the protocol office or the auditor in scope. Records dsr.viewed (scope detail:company
 * when the role's membership is in the request's company, else detail:subtree) before returning.
 * Errors: errors.not_found, ForbiddenError.
 */
export async function getDsr(db: Db, actor: Actor, id: string): Promise<DsrSummary> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new DomainError('errors.not_found');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const row = (await tx
      .selectFrom('tema.data_subject_requests')
      .select(COLUMNS)
      .where('id', '=', id)
      .executeTakeFirst()) as Row | undefined;
    if (!row) throw new DomainError('errors.not_found');
    const resource = { companyId: row.company_id };
    authorize(actor, 'dsr.read', resource);
    const role = actingRole(actor, 'dsr.read', resource);
    if (!role) throw new Error('unreachable: authorised without a role');
    await recordView(
      tx,
      'dsr.viewed',
      { companyId: row.company_id, id: row.id, actorRole: role.role, requestId: actor.requestId },
      role.companyId === row.company_id ? 'company' : 'subtree',
    );
    return summary(row);
  });
}

/**
 * The protocol office answers an open request (dsr.handle), logged as dsr.answered. Errors:
 * errors.not_found, ForbiddenError, errors.dsr.already_closed, errors.dsr.own_request,
 * errors.dsr.refusal_needs_reason. The row is locked through the update policy, so a person without
 * dsr.handle over it (an auditor included) gets errors.not_found, as for a row outside their scope:
 * nothing tells them it exists.
 *
 * Outcome `refused` is refused until slice 1.3: a refusal must carry a dictionary reason and a response
 * text the person sees (product invariant), and both arrive with slice 1.3 (content_texts). The database
 * refuses it as well (CHECK data_subject_requests_no_refusal_yet).
 */
export async function closeDsr(
  db: Db,
  actor: Actor,
  input: { id: string; outcome: 'answered' | 'refused' },
): Promise<DsrSummary> {
  if (input.outcome !== 'answered' && input.outcome !== 'refused') {
    throw new DomainError('errors.field.invalid_format', { field: 'outcome' });
  }
  if (input.outcome === 'refused') throw new DomainError('errors.dsr.refusal_needs_reason');
  if (!/^[0-9a-f-]{36}$/i.test(input.id)) throw new DomainError('errors.not_found');
  return withActor(db, { userId: actor.userId, requestId: actor.requestId }, async (tx) => {
    const current = (await tx
      .selectFrom('tema.data_subject_requests')
      .select(COLUMNS)
      .where('id', '=', input.id)
      .forUpdate()
      .executeTakeFirst()) as Row | undefined;
    if (!current) throw new DomainError('errors.not_found');
    const resource = { companyId: current.company_id };
    authorize(actor, 'dsr.handle', resource);
    const role = actingRole(actor, 'dsr.handle', resource);
    if (!role) throw new Error('unreachable: authorised without a role');
    if (current.status !== 'open') throw new DomainError('errors.dsr.already_closed');
    if (current.user_id === actor.userId) throw new DomainError('errors.dsr.own_request');
    const row = (await tx
      .updateTable('tema.data_subject_requests')
      .set({ status: input.outcome })
      .where('id', '=', input.id)
      .returning(COLUMNS)
      .executeTakeFirstOrThrow()) as Row;
    await appendAudit(tx, {
      companyId: row.company_id,
      ...dsrClosedBody({
        requestId: row.id,
        kind: row.kind,
        outcome: input.outcome,
        before: 'open',
        dueAt: row.due_at,
      }),
      actor: { id: actor.userId, role: role.role },
      requestId: actor.requestId ?? null,
    });
    return summary(row);
  });
}

/** closeDsr with outcome `answered`. */
export function answerDsr(db: Db, actor: Actor, id: string): Promise<DsrSummary> {
  return closeDsr(db, actor, { id, outcome: 'answered' });
}
