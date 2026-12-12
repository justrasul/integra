// Types of the independent audit verifier. Problem codes are stable: the web app translates them.

/** One database connection (pg.Client or a checked-out pg.PoolClient), not a pool. */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: object[] }>;
}

export interface VerifyOptions {
  /** Directory of witness files to compare with the anchors (FilesystemWitness layout). */
  witnessDir?: string;
  /** Verify only these companies' chains and read batches. Anchor hashes are always checked. */
  companyIds?: string[];
  /** Most problems listed in the report (all are counted). Default 1000. */
  maxProblems?: number;
  /** Rows fetched per query. Default 5000. */
  pageSize?: number;
  /** Report `anchor.stale` when the newest checkpoint is older than this many hours (or missing). */
  maxAnchorAgeHours?: number;
  /** Reference time for maxAnchorAgeHours; default the current time. */
  now?: Date;
}

export type ProblemCode =
  | 'chain.seq_gap'
  | 'chain.prev_hash_mismatch'
  | 'chain.hash_mismatch'
  | 'chain.at_mismatch'
  | 'chain.id_order'
  | 'chain.body_invalid'
  | 'chain.body_not_canonical'
  | 'chain.body_column_mismatch'
  | 'chain.head_missing'
  | 'chain.head_mismatch'
  | 'chain.head_without_entries'
  | 'reads.batch_invalid'
  | 'reads.batch_overlap'
  | 'reads.unsealed_gap'
  | 'reads.count_mismatch'
  | 'reads.range_mismatch'
  | 'reads.root_mismatch'
  | 'anchor.root_hash_mismatch'
  | 'anchor.short_code_mismatch'
  | 'anchor.body_invalid'
  | 'anchor.body_not_canonical'
  | 'anchor.link_broken'
  | 'anchor.head_mismatch'
  | 'anchor.head_missing'
  | 'anchor.batch_mismatch'
  | 'anchor.batch_missing'
  | 'anchor.batch_unlisted'
  | 'anchor.stale'
  | 'witness.dir_unreadable'
  | 'witness.no_files'
  | 'witness.file_invalid'
  | 'witness.anchor_missing'
  | 'witness.anchor_mismatch'
  | 'witness.file_missing';

export interface Problem {
  code: ProblemCode;
  /** English technical detail for the command-line report. */
  message: string;
  companyId?: string;
  /** Entry seq, batch id, anchor id or file name the problem is about. */
  ref?: string;
}

export interface VerifyReport {
  ok: boolean;
  verifiedAt: string;
  chains: { chains: number; entries: number };
  reads: { batches: number; sealedEvents: number; pendingEvents: number };
  anchors: {
    anchors: number;
    latest: { id: string; createdAt: string | null; rootHash: string; shortCode: string } | null;
  };
  witness: { dir: string; files: number } | null;
  problemCount: number;
  problems: Problem[];
}

export class ProblemLog {
  readonly listed: Problem[] = [];
  count = 0;

  constructor(private readonly max: number) {}

  add(problem: Problem): void {
    this.count++;
    if (this.listed.length < this.max) this.listed.push(problem);
  }
}

export async function selectRows<T>(client: Queryable, text: string, values?: unknown[]): Promise<T[]> {
  const result = await client.query(text, values);
  return result.rows as T[];
}

/** Lowest UUID: a keyset cursor that sorts before every company. */
export const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** The timestamp text format of audit.append, applied in SQL so microseconds are kept. */
export const UTC_TEXT = `'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`;
