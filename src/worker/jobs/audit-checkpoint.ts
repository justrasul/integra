import type { Logger } from 'pino';
import { createCheckpoint, type Witness } from '@/modules/audit';
import type { Clock } from '@/platform/clock';
import { type Db, sql } from '@/platform/db';
import { AUDIT_JOB_LOCK, withAdvisoryLock } from './lock';
import { AUDIT_LOCK_WAIT_MS } from './settings';

export interface CheckpointJobDeps {
  /** Application role, no actor. Pool of at least three connections (lock, sealing, checkpoint). */
  db: Db;
  witnesses: readonly Witness[];
  clock: Clock;
  log: Logger;
  signal?: AbortSignal;
}

export type CheckpointJobResult =
  | { skipped: 'no_holding' }
  | {
      anchorId: string;
      createdAt: string;
      shortCode: string;
      rootHash: string;
      chains: number;
      readBatches: number;
      sealedNow: number;
      witnesses: Array<{ witness: string; ok: boolean; ref: string | null; error: string | null }>;
    };

/** Thrown when the checkpoint was recorded but not every witness stored it; pg-boss retries the job. */
export class CheckpointNotWitnessedError extends Error {
  constructor(readonly anchorId: string) {
    super(`audit checkpoint ${anchorId} was not stored by every witness`);
    this.name = 'CheckpointNotWitnessedError';
  }
}

/**
 * Job `audit.checkpoint` (ADR 0007 §4): seals pending views, anchors every chain head and new read
 * batch, writes the anchor to the witnesses and logs its short code. A database without a holding
 * has no chains yet, so the run is skipped. A witness failure is logged as an ALERT and fails the job
 * so that it is retried; the anchor itself stays recorded either way.
 */
export async function runAuditCheckpoint(deps: CheckpointJobDeps): Promise<CheckpointJobResult> {
  const { db, log } = deps;
  return withAdvisoryLock(
    db,
    AUDIT_JOB_LOCK,
    async () => {
      const holding = await sql<{ id: string | null }>`select tema.holding_id()::text as id`.execute(db);
      if (!holding.rows[0]?.id) {
        log.warn('audit checkpoint skipped: the holding (root company) does not exist yet');
        return { skipped: 'no_holding' as const };
      }

      const cp = await createCheckpoint(db, deps.witnesses, deps.clock);
      const result: CheckpointJobResult = {
        anchorId: cp.anchorId,
        createdAt: cp.createdAt,
        shortCode: cp.shortCode,
        rootHash: cp.rootHash,
        chains: cp.heads.length,
        readBatches: cp.readBatches.length,
        sealedNow: cp.sealed.length,
        witnesses: cp.witnessResults.map((w) => ({
          witness: w.name,
          ok: w.ok,
          ref: w.ref ?? null,
          error: w.error ?? null,
        })),
      };

      if (!cp.witnessed) {
        log.error(
          { alert: 'audit_checkpoint_unwitnessed', ...result },
          `ALERT: audit checkpoint ${cp.shortCode} was recorded but not stored by every witness; ` +
            'the job will be retried. Check the witness storage.',
        );
        throw new CheckpointNotWitnessedError(cp.anchorId);
      }
      log.info(result, `audit checkpoint created, short code ${cp.shortCode}`);
      return result;
    },
    { waitMs: AUDIT_LOCK_WAIT_MS, log, ...(deps.signal ? { signal: deps.signal } : {}) },
  );
}
