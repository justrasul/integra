import pg from 'pg';
import { type VerifyReport, verifyAll } from '@/cli/audit-verifier';
import { authorize, rolesFor } from '@/modules/access/policy';
import type { Actor } from '@/modules/access/types';
import { db as appDb, type Db, logClientErrors, sql, withActor } from '@/platform/db';
import { env } from '@/platform/env';
import { type AppendedEntry, appendAudit } from './append';

export interface VerifyNowOptions {
  /** Verify one company's chain and read batches; default: the whole log (holding-level right). */
  companyId?: string;
  /**
   * Witness directory to compare the anchors with; default AUDIT_WITNESS_DIR, the directory the
   * checkpoint job writes to. Always checked: without it a deleted or replaced newest checkpoint
   * goes unnoticed, so an unreadable directory makes the result not ok.
   */
  witnessDir?: string;
  /** Application database for the result entry; default the process-wide pool. */
  db?: Db;
  /** Read-only auditor connection; default DATABASE_AUDITOR_URL. */
  auditorUrl?: string;
}

export interface VerifyNowResult {
  report: VerifyReport;
  entry: AppendedEntry;
}

/**
 * "Verify now": runs the independent verifier over the auditor's read-only connection, compares the
 * anchors with the witness directory, and records the outcome as `audit.chain_verified` on the
 * verified chain (the holding's for a full run). The result is recorded whether or not the log
 * verifies.
 */
export async function verifyNow(actor: Actor, opts: VerifyNowOptions = {}): Promise<VerifyNowResult> {
  const database = opts.db ?? appDb();
  const companyId = opts.companyId ?? (await holdingId(database));
  authorize(actor, 'audit.verify', { companyId });
  const allowed = rolesFor('audit.verify');
  const grant = actor.roles.find((r) => allowed.includes(r.role) && r.scopeCompanyIds.includes(companyId));
  if (!grant) throw new Error('audit.verify was authorised without a granting role');

  const auditorUrl = opts.auditorUrl ?? env().DATABASE_AUDITOR_URL;
  if (!auditorUrl) throw new Error('DATABASE_AUDITOR_URL is not configured');
  const witnessDir = opts.witnessDir ?? env().AUDIT_WITNESS_DIR;
  const client = logClientErrors(new pg.Client({ connectionString: auditorUrl }), 'audit');
  await client.connect();
  let report: VerifyReport;
  try {
    report = await verifyAll(client, {
      companyIds: opts.companyId === undefined ? undefined : [opts.companyId],
      witnessDir,
    });
  } finally {
    await client.end();
  }

  const entry = await withActor(database, { userId: actor.userId, requestId: actor.requestId }, (tx) =>
    appendAudit(tx, {
      companyId,
      action: 'audit.chain_verified',
      actor: { id: actor.userId, role: grant.role },
      subject: { type: 'audit_log', id: companyId },
      after: {
        ok: report.ok,
        scope: opts.companyId === undefined ? 'holding' : 'company',
        problems: report.problemCount,
        chains: report.chains.chains,
        entries: report.chains.entries,
        read_batches: report.reads.batches,
        anchors: report.anchors.anchors,
        witness_files: report.witness?.files ?? null,
      },
      requestId: actor.requestId ?? null,
    }),
  );
  return { report, entry };
}

async function holdingId(database: Db): Promise<string> {
  const r = await sql<{ id: string | null }>`select tema.holding_id()::text as id`.execute(database);
  const id = r.rows[0]?.id;
  if (!id) throw new Error('the holding (root company) does not exist');
  return id;
}
