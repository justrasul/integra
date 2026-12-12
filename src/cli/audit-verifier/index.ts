// Independent verifier of the TEMA audit log (ADR 0007 §5). Depends only on Node built-ins and a
// PostgreSQL connection: no application code, so an auditor can run it alone against a read-only
// replica. The web app may call verifyAll; this directory never imports from the app.

import { AnchoredHeads, checkAnchorAge, checkAnchoredBatches, checkAnchors, loadAnchors } from './anchors';
import { verifyChains } from './chains';
import { verifyReads } from './reads';
import { ProblemLog, type Queryable, type VerifyOptions, type VerifyReport } from './types';
import { verifyWitnessDir } from './witness-dir';

export { formatReport } from './report';
export type { Problem, ProblemCode, Queryable, VerifyOptions, VerifyReport } from './types';

/**
 * Verifies every chain, read batch and anchor in one consistent snapshot (REPEATABLE READ, read
 * only), then the witness directory if given. `client` must be a single connection, not a pool.
 */
export async function verifyAll(client: Queryable, opts: VerifyOptions = {}): Promise<VerifyReport> {
  const problems = new ProblemLog(opts.maxProblems ?? 1000);
  const pageSize = opts.pageSize ?? 5000;
  const companies = opts.companyIds && opts.companyIds.length > 0 ? opts.companyIds : null;
  const filter = companies ? new Set(companies) : null;

  await client.query('begin isolation level repeatable read read only');
  let snapshot: Omit<VerifyReport, 'ok' | 'verifiedAt' | 'witness' | 'problemCount' | 'problems'>;
  let anchors: ReturnType<typeof checkAnchors>;
  try {
    anchors = checkAnchors(await loadAnchors(client), problems);
    const chains = await verifyChains(
      client,
      problems,
      new AnchoredHeads(anchors, filter),
      companies,
      pageSize,
    );
    const reads = await verifyReads(client, problems, companies, pageSize);
    checkAnchoredBatches(anchors, reads.stored, filter, problems);
    const latest = anchors[anchors.length - 1];
    snapshot = {
      chains,
      reads: { batches: reads.batches, sealedEvents: reads.sealedEvents, pendingEvents: reads.pendingEvents },
      anchors: {
        anchors: anchors.length,
        latest: latest
          ? {
              id: latest.id,
              createdAt: latest.createdAt,
              rootHash: latest.rootHash,
              shortCode: latest.shortCode,
            }
          : null,
      },
    };
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => undefined);
    throw error;
  }

  if (opts.maxAnchorAgeHours !== undefined) {
    checkAnchorAge(anchors, opts.maxAnchorAgeHours, opts.now ?? new Date(), problems);
  }
  const witness = opts.witnessDir ? await verifyWitnessDir(opts.witnessDir, anchors, problems) : null;
  return {
    ok: problems.count === 0,
    verifiedAt: new Date().toISOString(),
    ...snapshot,
    witness,
    problemCount: problems.count,
    problems: problems.listed,
  };
}
