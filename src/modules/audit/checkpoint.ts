import type { Clock } from '@/platform/clock';
import { type Db, sql } from '@/platform/db';
import { appendAudit } from './append';
import { canonicalize } from './canonical';
import { sha256Hex, shortCode } from './hashing';
import { type SealedReadBatch, sealPendingReadBatches } from './reads';
import type { AnchorRecord, Witness, WitnessResult } from './witness';

export interface CheckpointHead {
  company_id: string;
  seq: string;
  hash: string;
}

export interface CheckpointReadBatch {
  id: string;
  company_id: string;
  first_id: string;
  last_id: string;
  leaf_count: number;
  merkle_root: string;
}

export interface Checkpoint {
  anchorId: string;
  createdAt: string;
  rootHash: string;
  shortCode: string;
  heads: CheckpointHead[];
  readBatches: CheckpointReadBatch[];
  sealed: SealedReadBatch[];
  witnessResults: WitnessResult[];
  /** True when every witness stored the checkpoint. */
  witnessed: boolean;
}

/**
 * Makes one checkpoint (ADR 0007 §4):
 * 1. seals pending read events into Merkle batches;
 * 2. builds the canonical body {v: 1, created_at, prev_root_hash, heads, read_batches} from every
 *    chain head and every read batch no earlier checkpoint listed; root_hash = SHA-256(body);
 * 3. hands it to each witness;
 * 4. records the anchor with the witness results and appends `audit.checkpoint_created` to the
 *    holding's chain, in one transaction.
 * Runs as the application role without an actor (the worker's daily job or the CLI). Witness
 * failures are recorded and reported in the result, not thrown.
 */
export async function createCheckpoint(
  db: Db,
  witnesses: readonly Witness[],
  clock: Clock,
): Promise<Checkpoint> {
  const sealed = await sealPendingReadBatches(db);

  return db.transaction().execute(async (tx) => {
    const holding = await sql<{ id: string | null }>`select tema.holding_id()::text as id`.execute(tx);
    const holdingId = holding.rows[0]?.id;
    if (!holdingId) throw new Error('an audit checkpoint needs the holding (root company) to exist');

    // Takes the checkpoint lock first: a concurrent checkpoint waits and then builds on this one.
    const inputs = await sql<{ prev_root_hash: string | null; read_batches: CheckpointReadBatch[] }>`
      select prev_root_hash, read_batches from audit.checkpoint_inputs()`.execute(tx);
    const state = inputs.rows[0];
    if (!state) throw new Error('audit.checkpoint_inputs returned no row');
    const heads = await sql<CheckpointHead>`
      select company_id::text, seq::text, hash from audit.current_heads()`.execute(tx);

    const createdAt = clock.now().toISOString();
    const body = canonicalize({
      v: 1,
      created_at: createdAt,
      prev_root_hash: state.prev_root_hash,
      heads: heads.rows,
      read_batches: state.read_batches,
    });
    const rootHash = sha256Hex(body);
    const anchor: AnchorRecord = { createdAt, rootHash, shortCode: shortCode(rootHash), body };

    const witnessResults: WitnessResult[] = [];
    for (const witness of witnesses) {
      try {
        witnessResults.push(await witness.write(anchor));
      } catch {
        witnessResults.push({ name: witness.name, ok: false, error: 'witness_threw' });
      }
    }

    const recorded = await sql<{ id: string }>`
      select audit.record_anchor(${body}, ${rootHash}, ${anchor.shortCode},
                                 ${JSON.stringify(witnessResults)}::jsonb)::text as id`.execute(tx);
    const anchorId = recorded.rows[0]?.id;
    if (!anchorId) throw new Error('audit.record_anchor returned no id');

    const witnessed = witnesses.length > 0 && witnessResults.every((r) => r.ok);
    await appendAudit(tx, {
      companyId: holdingId,
      action: 'audit.checkpoint_created',
      actor: { id: null, role: 'system' },
      subject: { type: 'audit_anchor', id: anchorId },
      after: {
        root_hash: rootHash,
        chains: heads.rows.length,
        read_batches: state.read_batches.length,
        witnesses: witnessResults.map((r) => ({ witness: r.name, ok: r.ok })),
      },
    });

    return {
      anchorId,
      createdAt,
      rootHash,
      shortCode: anchor.shortCode,
      heads: heads.rows,
      readBatches: state.read_batches,
      sealed,
      witnessResults,
      witnessed,
    };
  });
}
