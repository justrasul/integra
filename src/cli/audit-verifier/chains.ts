import type { AnchoredHeads } from './anchors';
import { canonicalJson } from './canonical';
import { chainHash, GENESIS } from './crypto';
import { NIL_UUID, type ProblemLog, type Queryable, selectRows, UTC_TEXT } from './types';

// Decisions lane: one hash chain per company. Re-computes every link and checks that the stored
// columns say what the hashed body says.

interface EntryRow {
  id: string;
  company_id: string;
  seq: string;
  at_fmt: string;
  at_text: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  entry_version: number;
  subject_type: string | null;
  subject_id: string | null;
  before: unknown;
  after: unknown;
  request_id: string | null;
  body: string;
  prev_hash: string;
  hash: string;
}

interface HeadRow {
  company_id: string;
  seq: string;
  hash: string;
}

const BODY_KEYS = new Set([
  'v',
  'company_id',
  'action',
  'actor_id',
  'actor_role',
  'subject_type',
  'subject_id',
  'before',
  'after',
  'request_id',
]);

export interface ChainSummary {
  chains: number;
  entries: number;
}

export async function verifyChains(
  client: Queryable,
  problems: ProblemLog,
  anchored: AnchoredHeads,
  companies: string[] | null,
  pageSize: number,
): Promise<ChainSummary> {
  const heads = new Map(
    (
      await selectRows<HeadRow>(
        client,
        `select company_id::text as company_id, seq::text as seq, hash from audit.chain_heads
          where ($1::uuid[] is null or company_id = any($1::uuid[]))`,
        [companies],
      )
    ).map((h) => [h.company_id, h]),
  );

  let chain: ChainState | null = null;
  let chains = 0;
  let entries = 0;
  let cursor = { company: NIL_UUID, seq: '0' };
  for (;;) {
    const page = await selectRows<EntryRow>(
      client,
      // Order by the table's columns (e.*): the text aliases of the select list would sort as text.
      `select e.id::text as id, e.company_id::text as company_id, e.seq::text as seq,
              to_char(e.at at time zone 'UTC', ${UTC_TEXT}) as at_fmt, e.at_text,
              e.actor_id::text as actor_id, e.actor_role, e.action, e.entry_version, e.subject_type,
              e.subject_id, e.before, e.after, e.request_id, e.body, e.prev_hash, e.hash
         from audit.entries e
        where ($1::uuid[] is null or e.company_id = any($1::uuid[]))
          and (e.company_id, e.seq) > ($2::uuid, $3::bigint)
        order by e.company_id, e.seq
        limit $4`,
      [companies, cursor.company, cursor.seq, pageSize],
    );
    for (const row of page) {
      if (!chain || chain.companyId !== row.company_id) {
        if (chain) finishChain(chain, heads, problems);
        chain = newChain(row.company_id);
        chains++;
      }
      checkEntry(chain, row, problems);
      anchored.check(row.company_id, row.seq, row.hash, problems);
      entries++;
    }
    const last = page[page.length - 1];
    if (!last || page.length < pageSize) break;
    cursor = { company: last.company_id, seq: last.seq };
  }
  if (chain) finishChain(chain, heads, problems);
  for (const head of heads.values()) {
    problems.add({
      code: 'chain.head_without_entries',
      companyId: head.company_id,
      ref: head.seq,
      message: `company ${head.company_id}: chain head at seq ${head.seq} but the chain has no entries`,
    });
  }
  anchored.reportMissing(problems);
  return { chains, entries };
}

interface ChainState {
  companyId: string;
  nextSeq: bigint;
  prevHash: string;
  lastId: bigint;
  lastSeq: string | null;
  lastHash: string | null;
}

function newChain(companyId: string): ChainState {
  return { companyId, nextSeq: 1n, prevHash: GENESIS, lastId: 0n, lastSeq: null, lastHash: null };
}

function checkEntry(chain: ChainState, row: EntryRow, problems: ProblemLog): void {
  const where = `company ${row.company_id} seq ${row.seq}`;
  const report = (code: Parameters<ProblemLog['add']>[0]['code'], message: string) =>
    problems.add({ code, companyId: row.company_id, ref: row.seq, message: `${where}: ${message}` });

  const seq = BigInt(row.seq);
  if (seq !== chain.nextSeq)
    report('chain.seq_gap', `expected seq ${chain.nextSeq} (entries missing or inserted)`);
  if (row.prev_hash !== chain.prevHash)
    report('chain.prev_hash_mismatch', 'prev_hash does not link to the previous entry');
  if (chainHash(row.prev_hash, row.seq, row.at_text, row.body) !== row.hash) {
    report('chain.hash_mismatch', 'stored hash does not match the recomputed hash');
  }
  if (row.at_fmt !== row.at_text)
    report('chain.at_mismatch', 'the at column differs from the hashed at_text');
  const id = BigInt(row.id);
  if (id <= chain.lastId) report('chain.id_order', 'entry ids do not increase along the chain');
  checkBody(row, report);

  chain.nextSeq = seq + 1n;
  chain.prevHash = row.hash;
  chain.lastId = id;
  chain.lastSeq = row.seq;
  chain.lastHash = row.hash;
}

function checkBody(
  row: EntryRow,
  report: (
    code: 'chain.body_invalid' | 'chain.body_not_canonical' | 'chain.body_column_mismatch',
    message: string,
  ) => void,
): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.body);
  } catch {
    report('chain.body_invalid', 'body is not JSON');
    return;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    report('chain.body_invalid', 'body is not a JSON object');
    return;
  }
  const body = parsed as Record<string, unknown>;
  const unknownKeys = Object.keys(body).filter((k) => !BODY_KEYS.has(k));
  if (unknownKeys.length > 0 || !('v' in body) || !('company_id' in body) || !('action' in body)) {
    report('chain.body_invalid', 'body keys are not the entry keys');
    return;
  }
  let canonical: string | null = null;
  try {
    canonical = canonicalJson(body);
  } catch {
    canonical = null;
  }
  if (canonical !== row.body) report('chain.body_not_canonical', 'body is not RFC 8785 canonical JSON');

  const differs: string[] = [];
  const same = (a: unknown, b: unknown) => (a ?? null) === (b ?? null);
  if (body.v !== row.entry_version) differs.push('entry_version');
  if (body.company_id !== row.company_id) differs.push('company_id');
  if (body.action !== row.action) differs.push('action');
  if (!same(body.actor_id, row.actor_id)) differs.push('actor_id');
  if (!same(body.actor_role, row.actor_role)) differs.push('actor_role');
  if (!same(body.subject_type, row.subject_type)) differs.push('subject_type');
  if (!same(body.subject_id, row.subject_id)) differs.push('subject_id');
  if (!same(body.request_id, row.request_id)) differs.push('request_id');
  if (!sameJson(body.before, row.before)) differs.push('before');
  if (!sameJson(body.after, row.after)) differs.push('after');
  if (differs.length > 0)
    report('chain.body_column_mismatch', `columns differ from the hashed body: ${differs.join(', ')}`);
}

function sameJson(a: unknown, b: unknown): boolean {
  try {
    return canonicalJson(a ?? null) === canonicalJson(b ?? null);
  } catch {
    return false;
  }
}

function finishChain(chain: ChainState, heads: Map<string, HeadRow>, problems: ProblemLog): void {
  const head = heads.get(chain.companyId);
  heads.delete(chain.companyId);
  if (!head) {
    problems.add({
      code: 'chain.head_missing',
      companyId: chain.companyId,
      message: `company ${chain.companyId}: entries exist but the chain head is missing`,
    });
  } else if (head.seq !== chain.lastSeq || head.hash !== chain.lastHash) {
    problems.add({
      code: 'chain.head_mismatch',
      companyId: chain.companyId,
      ref: head.seq,
      message: `company ${chain.companyId}: chain head (seq ${head.seq}) is not the last entry (seq ${chain.lastSeq})`,
    });
  }
}
