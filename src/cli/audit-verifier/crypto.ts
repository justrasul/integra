import { createHash } from 'node:crypto';

// Hash formulas, implemented from the specification rather than shared with the application.

export const GENESIS = '0'.repeat(64);

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Decisions-lane entry hash: sha256(prev_hash | seq | at_text | body). */
export function chainHash(prevHash: string, seq: string, atText: string, body: string): string {
  return sha256Hex(`${prevHash}|${seq}|${atText}|${body}`);
}

/**
 * Merkle Tree Hash of RFC 9162 §2.1.1 over leaf data strings (UTF-8):
 * MTH({d0}) = H(0x00 || d0); MTH(D[n]) = H(0x01 || MTH(D[0:k]) || MTH(D[k:n])), k = largest power of
 * two below n. Written recursively, straight from the definition.
 */
export function merkleTreeHash(leaves: readonly string[]): string {
  if (leaves.length === 0) throw new RangeError('Merkle tree without leaves');
  return mth(leaves, 0, leaves.length).toString('hex');
}

function mth(leaves: readonly string[], from: number, to: number): Buffer {
  const n = to - from;
  if (n === 1) {
    return createHash('sha256')
      .update(Buffer.from([0]))
      .update(leaves[from] as string, 'utf8')
      .digest();
  }
  let k = 1;
  while (k * 2 < n) k *= 2;
  return createHash('sha256')
    .update(Buffer.from([1]))
    .update(mth(leaves, from, from + k))
    .update(mth(leaves, from + k, to))
    .digest();
}

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Short code of a root hash: first 80 bits, Crockford base32, groups of four. */
export function shortCodeOf(rootHex: string): string {
  let bits = '';
  for (const digit of rootHex.slice(0, 20)) bits += Number.parseInt(digit, 16).toString(2).padStart(4, '0');
  const chars: string[] = [];
  for (let i = 0; i < 80; i += 5) chars.push(ALPHABET[Number.parseInt(bits.slice(i, i + 5), 2)] as string);
  return [0, 4, 8, 12].map((i) => chars.slice(i, i + 4).join('')).join('-');
}
