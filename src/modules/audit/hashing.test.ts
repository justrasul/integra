import { createHash, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { merkleTreeHash, shortCodeOf } from '../../cli/audit-verifier/crypto';
import { entryHash, GENESIS_HASH, merkleRootHex, SHORT_CODE_BITS, shortCode } from './hashing';

const sha = (...parts: Uint8Array[]) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

describe('Merkle root (RFC 9162 §2.1.1)', () => {
  it('hashes a single leaf with the 0x00 prefix and a pair with the 0x01 prefix', () => {
    const leaf = (s: string) => sha(Buffer.from([0]), Buffer.from(s, 'utf8'));
    expect(merkleRootHex(['a'])).toBe(leaf('a').toString('hex'));
    expect(merkleRootHex(['a', 'b'])).toBe(sha(Buffer.from([1]), leaf('a'), leaf('b')).toString('hex'));
    // Three leaves: k = 2, so the root is H(1 || H(1 || a || b) || c); c is promoted unchanged.
    expect(merkleRootHex(['a', 'b', 'c'])).toBe(
      sha(Buffer.from([1]), sha(Buffer.from([1]), leaf('a'), leaf('b')), leaf('c')).toString('hex'),
    );
  });

  it('equals the recursive definition (the verifier) for every size up to 70', () => {
    for (let n = 1; n <= 70; n++) {
      const leaves = Array.from({ length: n }, () => randomBytes(12).toString('base64'));
      expect(merkleRootHex(leaves), `n = ${n}`).toBe(merkleTreeHash(leaves));
    }
  });

  it('changes when a leaf changes, moves or disappears', () => {
    const root = merkleRootHex(['a', 'b', 'c', 'd', 'e']);
    expect(merkleRootHex(['a', 'b', 'x', 'd', 'e'])).not.toBe(root);
    expect(merkleRootHex(['b', 'a', 'c', 'd', 'e'])).not.toBe(root);
    expect(merkleRootHex(['a', 'b', 'c', 'd'])).not.toBe(root);
    expect(() => merkleRootHex([])).toThrow();
  });
});

describe('entry hash', () => {
  it('is sha256 of prev|seq|at_text|body over UTF-8', () => {
    const body = '{"action":"x.y","company_id":"c","v":1,"after":{"note":"Қ"}}';
    const expected = createHash('sha256')
      .update(Buffer.from(`${GENESIS_HASH}|1|2026-12-12T00:00:00.000000Z|${body}`, 'utf8'))
      .digest('hex');
    expect(entryHash(GENESIS_HASH, '1', '2026-12-12T00:00:00.000000Z', body)).toBe(expected);
  });
});

describe('short code', () => {
  it('carries the first 80 bits in Crockford base32, grouped by four', () => {
    expect(SHORT_CODE_BITS).toBe(80);
    expect(shortCode('f'.repeat(64))).toBe('ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    expect(shortCode('0'.repeat(64))).toBe('0000-0000-0000-0000');
    // Same value as audit.short_code() in the database for this input.
    expect(shortCode(`0123456789abcdef0123${'0'.repeat(44)}`)).toBe('04HM-ASW9-NF6Y-Y093');
    expect(shortCode(`0123456789abcdef0123${'f'.repeat(44)}`)).toBe('04HM-ASW9-NF6Y-Y093');
  });

  it('agrees with the verifier and never uses I, L, O or U', () => {
    for (let i = 0; i < 200; i++) {
      const root = randomBytes(32).toString('hex');
      const code = shortCode(root);
      expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
      expect(shortCodeOf(root)).toBe(code);
    }
    expect(() => shortCode('XYZ')).toThrow();
  });
});
