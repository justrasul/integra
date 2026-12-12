import { canonicalJson } from './canonical';
import { sha256Hex, shortCodeOf } from './crypto';
import { type ProblemLog, type Queryable, selectRows } from './types';

// Anchors are the checkpoints sent to external witnesses. Each one fixes, at its time, the head of
// every chain and the read batches sealed since the previous checkpoint, and names its predecessor.

export interface AnchoredHead {
  companyId: string;
  seq: string;
  hash: string;
}

export interface AnchoredBatch {
  id: string;
  companyId: string;
  firstId: string;
  lastId: string;
  leafCount: number;
  merkleRoot: string;
}

export interface Anchor {
  id: string;
  body: string;
  rootHash: string;
  shortCode: string;
  /** From the body; null when the body cannot be read. */
  createdAt: string | null;
  heads: AnchoredHead[];
  batches: AnchoredBatch[];
}

interface AnchorRow {
  id: string;
  body: string;
  root_hash: string;
  short_code: string;
}

export async function loadAnchors(client: Queryable): Promise<AnchorRow[]> {
  return selectRows<AnchorRow>(
    client,
    // a.id, not the text alias: ids must sort as numbers.
    'select a.id::text as id, a.body, a.root_hash, a.short_code from audit.anchors a order by a.id',
  );
}

/** Checks each anchor on its own and the links between them; returns them parsed. */
export function checkAnchors(rows: readonly AnchorRow[], problems: ProblemLog): Anchor[] {
  const anchors: Anchor[] = [];
  let previousRoot: string | null = null;
  for (const row of rows) {
    const ref = `anchor ${row.id}`;
    if (sha256Hex(row.body) !== row.root_hash) {
      problems.add({
        code: 'anchor.root_hash_mismatch',
        ref: row.id,
        message: `${ref}: root_hash is not SHA-256(body)`,
      });
    }
    if (!/^[0-9a-f]{64}$/.test(row.root_hash) || shortCodeOf(row.root_hash) !== row.short_code) {
      problems.add({
        code: 'anchor.short_code_mismatch',
        ref: row.id,
        message: `${ref}: short code does not match the root`,
      });
    }
    const parsed = parseAnchorBody(row.body);
    if (!parsed) {
      problems.add({
        code: 'anchor.body_invalid',
        ref: row.id,
        message: `${ref}: body is not a version 1 checkpoint`,
      });
      anchors.push({ ...base(row), createdAt: null, heads: [], batches: [] });
      previousRoot = row.root_hash;
      continue;
    }
    // A body the canonicaliser refuses (a lone surrogate escape, for example) is reported like any
    // other non-canonical body, never thrown: the rest of the report must still be produced.
    let canonical: string | null = null;
    try {
      canonical = canonicalJson(parsed.raw);
    } catch {
      canonical = null;
    }
    if (canonical !== row.body) {
      problems.add({
        code: 'anchor.body_not_canonical',
        ref: row.id,
        message: `${ref}: body is not canonical JSON`,
      });
    }
    if (parsed.prevRootHash !== previousRoot) {
      problems.add({
        code: 'anchor.link_broken',
        ref: row.id,
        message: `${ref}: names ${parsed.prevRootHash ?? 'no'} predecessor, but the previous anchor is ${previousRoot ?? 'none'} (an anchor was removed or replaced)`,
      });
    }
    anchors.push({ ...base(row), createdAt: parsed.createdAt, heads: parsed.heads, batches: parsed.batches });
    previousRoot = row.root_hash;
  }
  return anchors;
}

function base(row: AnchorRow): Pick<Anchor, 'id' | 'body' | 'rootHash' | 'shortCode'> {
  return { id: row.id, body: row.body, rootHash: row.root_hash, shortCode: row.short_code };
}

interface ParsedAnchorBody {
  raw: unknown;
  createdAt: string;
  prevRootHash: string | null;
  heads: AnchoredHead[];
  batches: AnchoredBatch[];
}

const isString = (v: unknown): v is string => typeof v === 'string';

export function parseAnchorBody(body: string): ParsedAnchorBody | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const b = raw as Record<string, unknown>;
  const keys = Object.keys(b).sort().join(',');
  if (keys !== 'created_at,heads,prev_root_hash,read_batches,v' || b.v !== 1) return null;
  if (!isString(b.created_at) || !(b.prev_root_hash === null || isString(b.prev_root_hash))) return null;
  if (!Array.isArray(b.heads) || !Array.isArray(b.read_batches)) return null;

  const heads: AnchoredHead[] = [];
  for (const h of b.heads as unknown[]) {
    const r = h as Record<string, unknown> | null;
    if (!r || !isString(r.company_id) || !isString(r.seq) || !isString(r.hash)) return null;
    heads.push({ companyId: r.company_id, seq: r.seq, hash: r.hash });
  }
  const batches: AnchoredBatch[] = [];
  for (const x of b.read_batches as unknown[]) {
    const r = x as Record<string, unknown> | null;
    if (
      !r ||
      !isString(r.id) ||
      !isString(r.company_id) ||
      !isString(r.first_id) ||
      !isString(r.last_id) ||
      typeof r.leaf_count !== 'number' ||
      !isString(r.merkle_root)
    ) {
      return null;
    }
    batches.push({
      id: r.id,
      companyId: r.company_id,
      firstId: r.first_id,
      lastId: r.last_id,
      leafCount: r.leaf_count,
      merkleRoot: r.merkle_root,
    });
  }
  return { raw, createdAt: b.created_at, prevRootHash: b.prev_root_hash, heads, batches };
}

/**
 * Chain positions fixed by anchors, keyed by company and seq. The chain walk ticks them off; what is
 * left afterwards no longer exists in the database (rollback or truncation after a checkpoint).
 */
export class AnchoredHeads {
  private readonly byCompany = new Map<string, Map<string, Array<{ anchorId: string; hash: string }>>>();

  constructor(anchors: readonly Anchor[], companyFilter: ReadonlySet<string> | null) {
    for (const a of anchors) {
      for (const h of a.heads) {
        if (companyFilter && !companyFilter.has(h.companyId)) continue;
        let seqs = this.byCompany.get(h.companyId);
        if (!seqs) {
          seqs = new Map();
          this.byCompany.set(h.companyId, seqs);
        }
        const list = seqs.get(h.seq) ?? [];
        list.push({ anchorId: a.id, hash: h.hash });
        seqs.set(h.seq, list);
      }
    }
  }

  /** Compares an existing entry with every anchor that fixed its position. */
  check(companyId: string, seq: string, hash: string, problems: ProblemLog): void {
    const seqs = this.byCompany.get(companyId);
    const list = seqs?.get(seq);
    if (!seqs || !list) return;
    for (const expected of list) {
      if (expected.hash !== hash) {
        problems.add({
          code: 'anchor.head_mismatch',
          companyId,
          ref: seq,
          message: `company ${companyId} seq ${seq}: entry differs from the one fixed by anchor ${expected.anchorId} (history rewritten after a checkpoint)`,
        });
      }
    }
    seqs.delete(seq);
  }

  reportMissing(problems: ProblemLog): void {
    for (const [companyId, seqs] of this.byCompany) {
      for (const [seq, list] of seqs) {
        problems.add({
          code: 'anchor.head_missing',
          companyId,
          ref: seq,
          message: `company ${companyId} seq ${seq}: fixed by anchor ${list.map((x) => x.anchorId).join(', ')} but no longer in the chain (entries removed or chain rolled back)`,
        });
      }
    }
  }
}

export interface StoredBatch {
  id: string;
  company_id: string;
  first_id: string;
  last_id: string;
  leaf_count: number;
  merkle_root: string;
}

/** Every batch an anchor listed must still be stored unchanged, and no older batch may be unlisted. */
export function checkAnchoredBatches(
  anchors: readonly Anchor[],
  stored: readonly StoredBatch[],
  companyFilter: ReadonlySet<string> | null,
  problems: ProblemLog,
): void {
  const byId = new Map(stored.map((b) => [b.id, b]));
  const listed = new Set<string>();
  let maxListed = 0n;
  for (const a of anchors) {
    for (const x of a.batches) {
      listed.add(x.id);
      if (/^[0-9]+$/.test(x.id) && BigInt(x.id) > maxListed) maxListed = BigInt(x.id);
      if (companyFilter && !companyFilter.has(x.companyId)) continue;
      const s = byId.get(x.id);
      if (!s) {
        problems.add({
          code: 'anchor.batch_missing',
          companyId: x.companyId,
          ref: x.id,
          message: `read batch ${x.id}: listed by anchor ${a.id} but no longer stored`,
        });
      } else if (
        s.company_id !== x.companyId ||
        s.first_id !== x.firstId ||
        s.last_id !== x.lastId ||
        s.leaf_count !== x.leafCount ||
        s.merkle_root !== x.merkleRoot
      ) {
        problems.add({
          code: 'anchor.batch_mismatch',
          companyId: x.companyId,
          ref: x.id,
          message: `read batch ${x.id}: differs from the one listed by anchor ${a.id}`,
        });
      }
    }
  }
  for (const s of stored) {
    if (companyFilter && !companyFilter.has(s.company_id)) continue;
    if (BigInt(s.id) <= maxListed && !listed.has(s.id)) {
      problems.add({
        code: 'anchor.batch_unlisted',
        companyId: s.company_id,
        ref: s.id,
        message: `read batch ${s.id}: older than the latest anchored batch but listed by no anchor`,
      });
    }
  }
}

/**
 * Entries written after the newest checkpoint are protected by the database alone until the next
 * checkpoint reaches a witness (ADR 0007, amendment of 2026-12-12). Reports `anchor.stale` when that
 * window is longer than `maxHours`, or when there is no checkpoint at all, so that a monitor running
 * the verifier notices a checkpoint job that stopped.
 */
export function checkAnchorAge(
  anchors: readonly Anchor[],
  maxHours: number,
  now: Date,
  problems: ProblemLog,
): void {
  const latest = anchors[anchors.length - 1];
  if (!latest) {
    problems.add({ code: 'anchor.stale', message: 'no checkpoint yet: nothing in the log is witnessed' });
    return;
  }
  const at = latest.createdAt === null ? Number.NaN : Date.parse(latest.createdAt);
  if (Number.isNaN(at) || now.getTime() - at > maxHours * 3_600_000) {
    problems.add({
      code: 'anchor.stale',
      ref: latest.id,
      message: `newest checkpoint ${latest.id} (${latest.createdAt ?? 'unreadable time'}) is older than ${maxHours} h: later entries are not witnessed yet`,
    });
  }
}
