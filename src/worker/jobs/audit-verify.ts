import pg from 'pg';
import type { Logger } from 'pino';
import { type Problem, type VerifyReport, verifyAll } from '@/cli/audit-verifier';
import { type AppendedEntry, appendAudit } from '@/modules/audit';
import { type Db, logClientErrors, sql } from '@/platform/db';
import { AUDIT_JOB_LOCK, withAdvisoryLock } from './lock';
import { AUDIT_LOCK_WAIT_MS } from './settings';

export interface VerifyJobDeps {
  /** Application role, no actor: records the outcome. Pool of at least two connections. */
  db: Db;
  /** Read-only auditor role (DATABASE_AUDITOR_URL), the same connection the auditor's CLI uses. */
  auditorUrl: string;
  /** Witness directory to compare with the anchors; null to check the database only. */
  witnessDir: string | null;
  log: Logger;
  /** pg-boss job id, recorded as the entry's request id. */
  jobId?: string;
  signal?: AbortSignal;
}

/** Problems of one kind found by a verification, as recorded in the audit entry. */
export interface FailureSummary {
  kind: Problem['code'];
  count: number;
}

export interface VerifyJobResult {
  ok: boolean;
  problems: number;
  failures: FailureSummary[];
  chains: number;
  entries: number;
  readBatches: number;
  anchors: number;
  witnessFiles: number | null;
  latestShortCode: string | null;
  /** The `audit.chain_verified` entry, or null when there is no holding chain to record it on. */
  entry: AppendedEntry | null;
}

/** Thrown when the verifier itself could not run (no connection, query error); pg-boss retries. */
export class VerifierUnavailableError extends Error {
  constructor(cause: unknown) {
    super(`audit verification could not run: ${(cause as Error)?.message ?? String(cause)}`, { cause });
    this.name = 'VerifierUnavailableError';
  }
}

/**
 * Job `audit.verify` (ADR 0007 §5): runs the independent verifier over the auditor's read-only
 * connection, compares with the witness directory, and records the outcome as `audit.chain_verified`
 * on the holding's chain, as the system. A failed verification is logged at error level with an
 * "ALERT" marker; the job itself completes, since running it again would find the same thing. The
 * alert does not reach the auditor yet: notifications are not built (open item).
 */
export async function runAuditVerify(deps: VerifyJobDeps): Promise<VerifyJobResult> {
  const { db, log } = deps;
  return withAdvisoryLock(
    db,
    AUDIT_JOB_LOCK,
    async () => {
      let report: VerifyReport;
      try {
        report = await verify(deps.auditorUrl, deps.witnessDir);
      } catch (error) {
        const failure = new VerifierUnavailableError(error);
        log.error(
          { alert: 'audit_verify_not_run', err: failure },
          'ALERT: audit log verification could not run; the job will be retried',
        );
        throw failure;
      }

      const failures = summarize(report.problems);
      const holding = await sql<{ id: string | null }>`select tema.holding_id()::text as id`.execute(db);
      const holdingId = holding.rows[0]?.id ?? null;
      const entry = holdingId ? await record(db, holdingId, report, failures, deps.jobId) : null;
      const result: VerifyJobResult = {
        ok: report.ok,
        problems: report.problemCount,
        failures,
        chains: report.chains.chains,
        entries: report.chains.entries,
        readBatches: report.reads.batches,
        anchors: report.anchors.anchors,
        witnessFiles: report.witness?.files ?? null,
        latestShortCode: report.anchors.latest?.shortCode ?? null,
        entry,
      };

      if (!holdingId)
        log.warn('audit verification not recorded: the holding (root company) does not exist yet');
      if (report.ok) {
        log.info(result, 'audit log verified: no problems');
      } else {
        log.error(
          {
            alert: 'audit_verify_failed',
            ...result,
            // The first problems, for the person on call; the verifier CLI prints the full report.
            details: report.problems.slice(0, 20).map((p) => ({
              kind: p.code,
              companyId: p.companyId ?? null,
              ref: p.ref ?? null,
              detail: p.message,
            })),
          },
          `ALERT: audit log verification FAILED with ${report.problemCount} problem(s). ` +
            'Tell the auditor and run `pnpm audit:verify --witness-dir <dir>` for the full report.',
        );
      }
      return result;
    },
    { waitMs: AUDIT_LOCK_WAIT_MS, log, ...(deps.signal ? { signal: deps.signal } : {}) },
  );
}

async function verify(auditorUrl: string, witnessDir: string | null): Promise<VerifyReport> {
  const client = logClientErrors(new pg.Client({ connectionString: auditorUrl }), 'worker');
  await client.connect();
  try {
    return await verifyAll(client, witnessDir ? { witnessDir } : {});
  } finally {
    await client.end().catch(() => undefined);
  }
}

/** Problem kinds with their counts, from the problems the report lists (it counts all of them). */
export function summarize(problems: readonly Problem[]): FailureSummary[] {
  const counts = new Map<Problem['code'], number>();
  for (const p of problems) counts.set(p.code, (counts.get(p.code) ?? 0) + 1);
  return [...counts.entries()]
    .map(([kind, count]) => ({ kind, count }))
    .sort((a, b) => a.kind.localeCompare(b.kind));
}

/**
 * Appends `audit.chain_verified` on the holding's chain. The body carries the keys of the audit
 * module's "verify now" entry, plus `failures` (problem kinds and counts) for a failed run.
 */
async function record(
  db: Db,
  holdingId: string,
  report: VerifyReport,
  failures: FailureSummary[],
  jobId: string | undefined,
): Promise<AppendedEntry> {
  return db.transaction().execute((tx) =>
    appendAudit(tx, {
      companyId: holdingId,
      action: 'audit.chain_verified',
      actor: { id: null, role: 'system' },
      subject: { type: 'audit_log', id: holdingId },
      after: {
        ok: report.ok,
        scope: 'holding',
        problems: report.problemCount,
        chains: report.chains.chains,
        entries: report.chains.entries,
        read_batches: report.reads.batches,
        anchors: report.anchors.anchors,
        witness_files: report.witness?.files ?? null,
        failures: failures.map((f) => ({ kind: f.kind, count: f.count })),
      },
      requestId: jobId ?? null,
    }),
  );
}
