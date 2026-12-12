import type { StoredBatch } from './anchors';
import { canonicalJson } from './canonical';
import { merkleTreeHash } from './crypto';
import { NIL_UUID, type ProblemLog, type Queryable, selectRows, UTC_TEXT } from './types';

// Reads lane: every sealed batch must cover a contiguous run of the company's read events, and its
// Merkle root must re-compute from them. Leaf data = canonical JSON of the event (format version 1).

interface EventRow {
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

function leafData(e: EventRow): string {
  return canonicalJson({
    v: 1,
    id: e.id,
    company_id: e.company_id,
    at: e.at_text,
    actor_id: e.actor_id,
    actor_role: e.actor_role,
    subject_type: e.subject_type,
    subject_id: e.subject_id,
    scope: e.scope,
    request_id: e.request_id,
  });
}

export interface ReadsSummary {
  batches: number;
  sealedEvents: number;
  pendingEvents: number;
  stored: StoredBatch[];
}

interface CompanyState {
  batches: StoredBatch[];
  next: number;
  leaves: string[];
  leafIds: string[];
}

export async function verifyReads(
  client: Queryable,
  problems: ProblemLog,
  companies: string[] | null,
  pageSize: number,
): Promise<ReadsSummary> {
  const stored = await selectRows<StoredBatch>(
    client,
    // Order by the table's columns (b.*): the text aliases of the select list would sort as text.
    `select b.id::text as id, b.company_id::text as company_id, b.first_id::text as first_id,
            b.last_id::text as last_id, b.leaf_count, b.merkle_root
       from audit.read_batches b
      where ($1::uuid[] is null or b.company_id = any($1::uuid[]))
      order by b.company_id, b.first_id, b.id`,
    [companies],
  );
  const byCompany = new Map<string, CompanyState>();
  for (const b of stored) {
    const state = byCompany.get(b.company_id) ?? { batches: [], next: 0, leaves: [], leafIds: [] };
    const prev = state.batches[state.batches.length - 1];
    if (BigInt(b.first_id) > BigInt(b.last_id) || b.leaf_count < 1) {
      problems.add({
        code: 'reads.batch_invalid',
        companyId: b.company_id,
        ref: b.id,
        message: `read batch ${b.id}: empty or reversed range`,
      });
    }
    if (prev && BigInt(b.first_id) <= BigInt(prev.last_id)) {
      problems.add({
        code: 'reads.batch_overlap',
        companyId: b.company_id,
        ref: b.id,
        message: `read batch ${b.id}: range overlaps batch ${prev.id}`,
      });
    }
    state.batches.push(b);
    byCompany.set(b.company_id, state);
  }

  let sealedEvents = 0;
  let pendingEvents = 0;
  let cursor = { company: NIL_UUID, id: '0' };
  for (;;) {
    const page = await selectRows<EventRow>(
      client,
      `select e.id::text as id, e.company_id::text as company_id,
              to_char(e.at at time zone 'UTC', ${UTC_TEXT}) as at_text, e.actor_id::text as actor_id,
              e.actor_role, e.subject_type, e.subject_id, e.scope, e.request_id
         from audit.read_events e
        where ($1::uuid[] is null or e.company_id = any($1::uuid[]))
          and (e.company_id, e.id) > ($2::uuid, $3::bigint)
        order by e.company_id, e.id
        limit $4`,
      [companies, cursor.company, cursor.id, pageSize],
    );
    for (const e of page) {
      const state = byCompany.get(e.company_id);
      const id = BigInt(e.id);
      if (state) {
        let batch = state.batches[state.next];
        while (batch && id > BigInt(batch.last_id)) {
          finishBatch(batch, state, problems);
          state.next++;
          batch = state.batches[state.next];
        }
        if (batch && id >= BigInt(batch.first_id)) {
          state.leaves.push(leafData(e));
          state.leafIds.push(e.id);
          sealedEvents++;
          continue;
        }
        if (batch) {
          problems.add({
            code: 'reads.unsealed_gap',
            companyId: e.company_id,
            ref: e.id,
            message: `read event ${e.id}: lies before read batch ${batch.id} but in no batch (added after sealing, or a batch is missing)`,
          });
          continue;
        }
      }
      pendingEvents++;
    }
    const last = page[page.length - 1];
    if (!last || page.length < pageSize) break;
    cursor = { company: last.company_id, id: last.id };
  }
  for (const state of byCompany.values()) {
    for (; state.next < state.batches.length; state.next++) {
      finishBatch(state.batches[state.next] as StoredBatch, state, problems);
    }
  }
  return { batches: stored.length, sealedEvents, pendingEvents, stored };
}

function finishBatch(batch: StoredBatch, state: CompanyState, problems: ProblemLog): void {
  const { leaves, leafIds } = state;
  const where = `read batch ${batch.id}`;
  if (leaves.length !== batch.leaf_count) {
    problems.add({
      code: 'reads.count_mismatch',
      companyId: batch.company_id,
      ref: batch.id,
      message: `${where}: sealed ${batch.leaf_count} events, ${leaves.length} found (events removed or added)`,
    });
  }
  if (leaves.length > 0) {
    if (leafIds[0] !== batch.first_id || leafIds[leafIds.length - 1] !== batch.last_id) {
      problems.add({
        code: 'reads.range_mismatch',
        companyId: batch.company_id,
        ref: batch.id,
        message: `${where}: first or last event of the range is missing`,
      });
    }
    if (merkleTreeHash(leaves) !== batch.merkle_root) {
      problems.add({
        code: 'reads.root_mismatch',
        companyId: batch.company_id,
        ref: batch.id,
        message: `${where}: Merkle root does not re-compute from its events (events changed)`,
      });
    }
  }
  state.leaves = [];
  state.leafIds = [];
}
