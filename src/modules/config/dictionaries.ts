import {
  authorize,
  authorizeInAnyCompany,
  can,
  canInAnyCompany,
  companyScope,
} from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { type AuditAction, appendAudit, type JsonValue } from '@/modules/audit';
import { type Db, sql, type Tx, withActor } from '@/platform/db';
import { ConflictError, DomainError } from '@/platform/errors';
import { actingRole, actorContext, assertId, holdingId } from './context';
import { changeStates, createdState, differs } from './dictionary-audit';
import {
  type DictionaryCreateInput,
  type DictionaryEntry,
  type DictionaryKind,
  type DictionaryUpdateInput,
  type EntryValues,
  entryValues,
  isDictionaryKind,
  KINDS,
  type KindSpec,
  toEntry,
} from './dictionary-kinds';
import {
  checkReferences,
  hasActiveChildren,
  insertRow,
  loadRow,
  snapshotRevision,
  toColumns,
  updateRow,
} from './dictionary-store';
import { parseInput } from './validation';

// Dictionaries service (ROADMAP Stage 0; DATA_MODEL "versioned configuration"). Every write runs in
// one actor-bound transaction: authorise, change the row (revision + 1), store the full new state in
// tema.dictionary_revisions, append the audit entry. Rows are never deleted, only deactivated.

export interface ListOptions {
  /**
   * Rows owned by this company. Holding-wide rows (company null) are included for rejection reasons
   * and deadlines, because they apply to every company. For companies: that company only.
   */
  companyId?: string;
  /** Include deactivated rows (default false). */
  includeInactive?: boolean;
}

export interface DictionaryRevision<K extends DictionaryKind = DictionaryKind> {
  id: string;
  kind: K;
  entityId: string;
  /** Company of the row at that revision (the company itself for kind `company`); null = holding-wide. */
  companyId: string | null;
  revision: number;
  /** The full row as it was after this revision. */
  state: DictionaryEntry<K>;
  changedBy: string | null;
  changedAt: Date;
}

function specOf(kind: DictionaryKind): KindSpec {
  if (!isDictionaryKind(kind)) throw new Error(`unknown dictionary kind ${String(kind)}`);
  return KINDS[kind];
}

function assertRevision(expectedRevision: number): void {
  if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw new ConflictError();
}

/** The company whose permissions and audit chain govern an existing row. */
function ownerOf(spec: KindSpec, entry: EntryValues, holding: string): string {
  switch (spec.ownership) {
    case 'self':
      return entry.id;
    case 'company':
      return String(entry.companyId);
    case 'optional_company':
      return typeof entry.companyId === 'string' ? entry.companyId : holding;
    case 'holding':
      return holding;
  }
}

/** The company a new row is created under: the parent for a company, else as for an existing row. */
function ownerOfNew(spec: KindSpec, data: Record<string, unknown>, holding: string): string {
  switch (spec.ownership) {
    case 'self':
      return String(data.parentId);
    case 'company':
      return String(data.companyId);
    case 'optional_company':
      return typeof data.companyId === 'string' ? data.companyId : holding;
    case 'holding':
      return holding;
  }
}

/** tema.dictionary_revisions.company_id: the row's own company; null for holding-wide rows. */
function revisionCompany(spec: KindSpec, entry: EntryValues): string | null {
  if (spec.ownership === 'self') return entry.id;
  if (spec.ownership === 'holding') return null;
  return typeof entry.companyId === 'string' ? entry.companyId : null;
}

interface WriteContext {
  tx: Tx;
  actor: Actor;
  spec: KindSpec;
  holding: string;
  /** Company the action was authorised for. */
  authorisedFor: string;
}

async function recordChange(
  ctx: WriteContext,
  entry: EntryValues,
  action: Extract<AuditAction, `dictionary.${string}`>,
  before: JsonValue | null,
  after: JsonValue,
): Promise<void> {
  const { tx, actor, spec, holding } = ctx;
  await snapshotRevision(tx, spec, entry.id, revisionCompany(spec, entry));
  await appendAudit(tx, {
    companyId: ownerOf(spec, entry, holding),
    action,
    actor: { id: actor.userId, role: actingRole(actor, spec.permission, ctx.authorisedFor) },
    subject: { type: spec.kind, id: entry.id },
    before,
    after,
    requestId: actor.requestId ?? null,
  });
}

/** Loads a row for a change: not found, not allowed and stale revision are told apart in that order. */
async function loadForWrite(
  tx: Tx,
  actor: Actor,
  spec: KindSpec,
  id: string,
  expectedRevision: number,
): Promise<{ ctx: WriteContext; current: EntryValues }> {
  const row = await loadRow(tx, spec, id);
  if (!row) throw new DomainError('errors.not_found');
  const current = entryValues(spec, row);
  const holding = await holdingId(tx);
  const authorisedFor = ownerOf(spec, current, holding);
  authorize(actor, spec.permission, { companyId: authorisedFor });
  if (current.revision !== expectedRevision) throw new ConflictError();
  return { ctx: { tx, actor, spec, holding, authorisedFor }, current };
}

function companyFilter(spec: KindSpec, companyId: string) {
  switch (spec.ownership) {
    case 'self':
      return sql`id = ${companyId}`;
    case 'company':
      return sql`company_id = ${companyId}`;
    case 'optional_company':
      return sql`(company_id = ${companyId} or company_id is null)`;
    case 'holding':
      return sql`true`;
  }
}

/** Rows of companies in `companyIds`; holding-wide rows (no company) apply everywhere. */
function scopeFilter(spec: KindSpec, companyIds: string[]) {
  const ids = companyIds.length > 0 ? sql.join(companyIds.map((id) => sql`${id}::uuid`)) : null;
  switch (spec.ownership) {
    case 'self':
      return ids ? sql`id in (${ids})` : sql`false`;
    case 'company':
      return ids ? sql`company_id in (${ids})` : sql`false`;
    case 'optional_company':
      return ids ? sql`(company_id is null or company_id in (${ids}))` : sql`company_id is null`;
    case 'holding':
      return sql`true`;
  }
}

/** May the actor read a row owned by `company` (null: holding-wide, readable with any read role)? */
function mayRead(actor: Actor, company: string | null): boolean {
  return company === null
    ? canInAnyCompany(actor, 'dictionary.read')
    : can(actor, 'dictionary.read', { companyId: company });
}

/** Entries of one dictionary that the actor may see, in display order. */
export async function list<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  opts: ListOptions = {},
): Promise<DictionaryEntry<K>[]> {
  const spec = specOf(kind);
  if (opts.companyId !== undefined) assertId(opts.companyId);
  // Without a company: a gate, then the filter by the companies the read roles cover.
  if (opts.companyId === undefined) authorizeInAnyCompany(actor, 'dictionary.read');
  else authorize(actor, 'dictionary.read', { companyId: opts.companyId });
  const readable = companyScope(actor, 'dictionary.read').all;
  return withActor(db, actorContext(actor), async (tx) => {
    const conditions = [];
    if (!opts.includeInactive) conditions.push(sql`active`);
    // Always limited to the companies the actor's dictionary.read roles cover; row-level security
    // (membership-based) is the backstop, not the filter (review finding security-01).
    conditions.push(scopeFilter(spec, readable));
    if (opts.companyId !== undefined) conditions.push(companyFilter(spec, opts.companyId));
    const where = conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``;
    const r = await sql<Record<string, unknown>>`select * from ${sql.table(spec.table)} ${where}
                                                 order by ${sql.raw(spec.orderBy)}`.execute(tx);
    return r.rows.map((row) => toEntry(kind, row));
  });
}

/** One entry; errors.not_found if it does not exist or the actor may not see it. */
export async function get<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  id: string,
): Promise<DictionaryEntry<K>> {
  const spec = specOf(kind);
  // A gate before the row is known; the row's company is checked below (mayRead).
  authorizeInAnyCompany(actor, 'dictionary.read');
  assertId(id);
  const row = await withActor(db, actorContext(actor), (tx) => loadRow(tx, spec, id));
  if (!row) throw new DomainError('errors.not_found');
  // A row of a company outside the actor's dictionary.read scope is not found (security-01).
  if (!mayRead(actor, revisionCompany(spec, entryValues(spec, row))))
    throw new DomainError('errors.not_found');
  return toEntry(kind, row);
}

/** Creates an entry at revision 1. Companies are created under an existing company of the actor's scope. */
export async function create<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  input: DictionaryCreateInput<K>,
): Promise<DictionaryEntry<K>> {
  const spec = specOf(kind);
  const data = parseInput(spec.create, input);
  return withActor(db, actorContext(actor), async (tx) => {
    const holding = await holdingId(tx);
    const authorisedFor = ownerOfNew(spec, data, holding);
    authorize(actor, spec.permission, { companyId: authorisedFor });
    await checkReferences(tx, spec, data);
    const entry = entryValues(spec, await insertRow(tx, spec, toColumns(spec, data)));
    await recordChange(
      { tx, actor, spec, holding, authorisedFor },
      entry,
      'dictionary.created',
      null,
      createdState(spec, entry),
    );
    return entry as unknown as DictionaryEntry<K>;
  });
}

/**
 * Changes the given fields if the entry is still at `expectedRevision` (else ConflictError). A change
 * that sets every field to its current value writes nothing and returns the entry unchanged.
 */
export async function update<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  id: string,
  changes: DictionaryUpdateInput<K>,
  expectedRevision: number,
): Promise<DictionaryEntry<K>> {
  const spec = specOf(kind);
  const patch = parseInput(spec.update, changes);
  assertId(id);
  assertRevision(expectedRevision);
  return withActor(db, actorContext(actor), async (tx) => {
    const { ctx, current } = await loadForWrite(tx, actor, spec, id, expectedRevision);
    const fields = Object.keys(patch).filter((field) => differs(field, current, patch));
    if (fields.length === 0) return current as unknown as DictionaryEntry<K>;
    const changed = Object.fromEntries(fields.map((field) => [field, patch[field]]));
    await checkReferences(tx, spec, changed);
    const row = await updateRow(tx, spec, id, expectedRevision, toColumns(spec, changed));
    if (!row) throw new ConflictError();
    const next = entryValues(spec, row);
    const states = changeStates(spec, current, next, fields);
    await recordChange(ctx, next, 'dictionary.updated', states.before, states.after);
    return next as unknown as DictionaryEntry<K>;
  });
}

async function setActive<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  id: string,
  expectedRevision: number,
  active: boolean,
): Promise<DictionaryEntry<K>> {
  const spec = specOf(kind);
  assertId(id);
  assertRevision(expectedRevision);
  return withActor(db, actorContext(actor), async (tx) => {
    const { ctx, current } = await loadForWrite(tx, actor, spec, id, expectedRevision);
    if (current.active === active) return current as unknown as DictionaryEntry<K>;
    if (!active && spec.ownership === 'self') {
      if (current.parentId === null) throw new DomainError('errors.dictionary.holding_required');
      if (await hasActiveChildren(tx, current.id))
        throw new DomainError('errors.dictionary.has_active_children');
    }
    if (active) {
      // A row comes back only under an active company and stage; people it names are not re-checked.
      const parents = Object.entries(spec.references).filter(([, target]) => target !== 'user');
      await checkReferences(tx, spec, Object.fromEntries(parents.map(([field]) => [field, current[field]])));
    }
    const row = await updateRow(tx, spec, id, expectedRevision, { active });
    if (!row) throw new ConflictError();
    const next = entryValues(spec, row);
    const states = changeStates(spec, current, next, ['active']);
    await recordChange(
      ctx,
      next,
      active ? 'dictionary.reactivated' : 'dictionary.deactivated',
      states.before,
      states.after,
    );
    return next as unknown as DictionaryEntry<K>;
  });
}

/** Retires an entry: it stays in history and in existing records but can no longer be chosen. */
export function deactivate<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  id: string,
  expectedRevision: number,
): Promise<DictionaryEntry<K>> {
  return setActive(db, actor, kind, id, expectedRevision, false);
}

/** Makes a retired entry available again; its company and stage must be active. */
export function reactivate<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  id: string,
  expectedRevision: number,
): Promise<DictionaryEntry<K>> {
  return setActive(db, actor, kind, id, expectedRevision, true);
}

/** Every stored revision of an entry, oldest first. Replaying them rebuilds the entry's history. */
export async function listRevisions<K extends DictionaryKind>(
  db: Db,
  actor: Actor,
  kind: K,
  id: string,
): Promise<DictionaryRevision<K>[]> {
  specOf(kind);
  // A gate before the rows are known; each revision's company is checked below (mayRead).
  authorizeInAnyCompany(actor, 'dictionary.read');
  assertId(id);
  // Raw SQL with a hand-written row type; keep it in step with tema.dictionary_revisions.
  const { rows } = await withActor(db, actorContext(actor), (tx) =>
    sql<{
      id: string;
      entity_id: string;
      company_id: string | null;
      revision: number;
      data: unknown;
      changed_by: string | null;
      changed_at: Date;
    }>`select id, entity_id, company_id, revision, data, changed_by, changed_at
         from tema.dictionary_revisions
        where kind = ${kind} and entity_id = ${id}
        order by revision`.execute(tx),
  );
  // Revisions of a row outside the actor's dictionary.read scope are not shown (security-01).
  return rows
    .filter((r) => mayRead(actor, r.company_id))
    .map((r) => ({
      id: r.id,
      kind,
      entityId: r.entity_id,
      companyId: r.company_id,
      revision: r.revision,
      state: toEntry(kind, r.data),
      changedBy: r.changed_by,
      changedAt: r.changed_at,
    }));
}
