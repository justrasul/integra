import { type Executor, sql } from '@/platform/db';
import { DomainError } from '@/platform/errors';
import { uuidv7 } from '@/platform/ids';
import { isUniqueViolation } from './context';
import type { KindSpec } from './dictionary-kinds';

// SQL of the dictionary write path. Every statement runs in the caller's actor-bound transaction,
// so row-level security applies to all of them. Table and column names come from KINDS, never from input.

type Row = Record<string, unknown>;

/** Column values for the given entry fields; localised names are sent as JSON. */
export function toColumns(spec: KindSpec, data: Row): Row {
  const out: Row = {};
  for (const [field, value] of Object.entries(data)) {
    const column = spec.columns[field];
    if (!column) throw new Error(`${spec.kind}.${field} is not a column`);
    out[column] = column === 'name_i18n' || column === 'keywords_i18n' ? JSON.stringify(value) : value;
  }
  return out;
}

export async function loadRow(tx: Executor, spec: KindSpec, id: string): Promise<Row | undefined> {
  const r = await sql<Row>`select * from ${sql.table(spec.table)} where id = ${id}`.execute(tx);
  return r.rows[0];
}

/**
 * Inserts a row with a client-made id and reads it back in a second statement: a new company only
 * enters the actor's scope after its own INSERT, so INSERT ... RETURNING would fail the read policy.
 */
export async function insertRow(tx: Executor, spec: KindSpec, columns: Row): Promise<Row> {
  const id = uuidv7();
  const entries = Object.entries({ id, ...columns });
  await sql`insert into ${sql.table(spec.table)} (${sql.join(entries.map(([c]) => sql.ref(c)))})
            values (${sql.join(entries.map(([, v]) => sql.val(v)))})`
    .execute(tx)
    .catch((error: unknown) => rethrowUnique(error, spec));
  const row = await loadRow(tx, spec, id);
  if (!row) throw new Error(`${spec.kind} ${id} is not readable after insert`);
  return row;
}

/** Applies `columns` and raises the revision, if the row is still at `expectedRevision`. */
export async function updateRow(
  tx: Executor,
  spec: KindSpec,
  id: string,
  expectedRevision: number,
  columns: Row,
): Promise<Row | undefined> {
  const assignments = Object.entries(columns).map(([c, v]) => sql`${sql.ref(c)} = ${v}`);
  const r = await sql<Row>`update ${sql.table(spec.table)}
                           set ${sql.join(assignments)}, revision = revision + 1
                           where id = ${id} and revision = ${expectedRevision}
                           returning *`
    .execute(tx)
    .catch((error: unknown) => rethrowUnique(rethrowSystemStage(error), spec));
  return r.rows[0];
}

/**
 * A stage the state machine names (tema.stages.system) is never deactivated and keeps its code and its
 * terminal flag (tema.stages_system_guard, SQLSTATE TT020; migration 20261214170000_topics.sql).
 */
function rethrowSystemStage(error: unknown): unknown {
  if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'TT020') {
    throw new DomainError('errors.dictionary.system_stage');
  }
  return error;
}

/** Stores the full current state of the row as its revision, attributed to the transaction's actor. */
export async function snapshotRevision(
  tx: Executor,
  spec: KindSpec,
  id: string,
  companyId: string | null,
): Promise<void> {
  const r =
    await sql`insert into tema.dictionary_revisions (kind, entity_id, company_id, revision, data, changed_by)
                      select ${spec.kind}, t.id, ${companyId}::uuid, t.revision, to_jsonb(t), tema.actor_id()
                        from ${sql.table(spec.table)} t
                       where t.id = ${id}`.execute(tx);
  if (r.numAffectedRows !== 1n) throw new Error(`no revision written for ${spec.kind} ${id}`);
}

/** Checks that each named reference exists and is visible to the actor; companies and stages must be active. */
export async function checkReferences(tx: Executor, spec: KindSpec, data: Row): Promise<void> {
  for (const [field, target] of Object.entries(spec.references)) {
    const value = data[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') throw new Error(`${spec.kind}.${field} must be an id`);
    if (target === 'user') {
      const r = await sql<{
        visible: boolean | null;
      }>`select tema.user_visible(${value}::uuid) as visible`.execute(tx);
      if (r.rows[0]?.visible !== true) throw new DomainError('errors.dictionary.reference_not_found');
      continue;
    }
    const table = target === 'company' ? 'tema.companies' : 'tema.stages';
    const r = await sql<{
      active: boolean;
    }>`select active from ${sql.table(table)} where id = ${value}`.execute(tx);
    const row = r.rows[0];
    if (!row) throw new DomainError('errors.dictionary.reference_not_found');
    if (!row.active) throw new DomainError('errors.dictionary.reference_inactive');
  }
}

export async function hasActiveChildren(tx: Executor, companyId: string): Promise<boolean> {
  const r = await sql<{ found: boolean }>`select exists (
      select 1 from tema.companies where parent_id = ${companyId} and active
    ) as found`.execute(tx);
  return r.rows[0]?.found === true;
}

function rethrowUnique(error: unknown, spec: KindSpec): never {
  if (!isUniqueViolation(error)) throw error;
  // Literal codes, so that the i18n lint can check each key exists in the catalogs.
  throw spec.uniqueError === 'errors.dictionary.sla_exists'
    ? new DomainError('errors.dictionary.sla_exists')
    : new DomainError('errors.dictionary.code_taken');
}
