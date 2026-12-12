import { createHash } from 'node:crypto';

// Hash formulas of the audit log. The SQL side (audit.append, audit.record_anchor) and the
// independent verifier implement the same formulas; tests check that all three agree.

export const GENESIS_HASH = '0'.repeat(64);

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Decisions-lane entry: sha256(prev_hash | seq | at_text | body), UTF-8, hex. */
export function entryHash(prevHash: string, seq: string, atText: string, body: string): string {
  return sha256Hex(`${prevHash}|${seq}|${atText}|${body}`);
}

// Reads-lane Merkle tree, RFC 9162 §2.1.1: leaf = H(0x00 || data), node = H(0x01 || left || right).
// Built bottom-up; an odd node at the end of a level is promoted unchanged. That yields exactly the
// RFC's recursive Merkle Tree Hash (split at the largest power of two below n), which the verifier
// implements independently.

export function leafHash(data: string): Buffer {
  return createHash('sha256')
    .update(Buffer.from([0x00]))
    .update(data, 'utf8')
    .digest();
}

export function nodeHash(left: Uint8Array, right: Uint8Array): Buffer {
  return createHash('sha256')
    .update(Buffer.from([0x01]))
    .update(left)
    .update(right)
    .digest();
}

/** Merkle root (hex) over leaf data strings, in order. A batch always has at least one leaf. */
export function merkleRootHex(leaves: readonly string[]): string {
  if (leaves.length === 0) throw new Error('a Merkle tree needs at least one leaf');
  let level: Buffer[] = leaves.map(leafHash);
  while (level.length > 1) {
    const next: Buffer[] = [];
    for (let i = 0; i + 1 < level.length; i += 2) {
      next.push(nodeHash(level[i] as Buffer, level[i + 1] as Buffer));
    }
    if (level.length % 2 === 1) next.push(level[level.length - 1] as Buffer);
    level = next;
  }
  return (level[0] as Buffer).toString('hex');
}

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Bits of the root hash carried by the short code: 16 Crockford base32 characters of 5 bits. */
export const SHORT_CODE_BITS = 80;

/**
 * Printable form of a checkpoint root for the auditor's mailbox or paper archive: the first 80 bits
 * in Crockford base32, e.g. `04HM-ASW9-NF6Y-Y093`. Matching a forged checkpoint to a printed code
 * would need about 2^80 hash evaluations. The full root is kept next to it in every witness.
 */
export function shortCode(rootHex: string): string {
  if (!/^[0-9a-f]{64}$/.test(rootHex)) throw new Error('root hash must be 64 lower-case hex digits');
  const bits = BigInt(`0x${rootHex.slice(0, SHORT_CODE_BITS / 4)}`);
  let code = '';
  for (let i = SHORT_CODE_BITS / 5 - 1; i >= 0; i--) {
    code += CROCKFORD[Number((bits >> BigInt(i * 5)) & 31n)];
  }
  return code.replace(/(.{4})(?=.)/g, '$1-');
}
