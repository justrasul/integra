import { randomInt } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { canonicalize } from '../../modules/audit/canonical';
import { canonicalJson } from './canonical';

// The verifier's canonicaliser is a separate implementation on purpose. It must agree with the
// application's on every input the application can hash, and reject what the application rejects.

const KEY_CHARS = ['a', 'b', 'Z', '1', '_', '\r', '\u0080', 'ö', '€', '😀', 'דּ', 'Қ', '"', '\\'];

function randomKey(): string {
  let s = '';
  for (let i = randomInt(0, 4); i > 0; i--) s += KEY_CHARS[randomInt(KEY_CHARS.length)];
  return s;
}

function randomValue(depth: number): unknown {
  switch (randomInt(depth > 3 ? 5 : 7)) {
    case 0:
      return null;
    case 1:
      return randomInt(2) === 0;
    case 2:
      return [0, -0, 1, -1, 0.1, 1e21, 1e-7, 5e-324, 2 ** 53, 333333333.3333333, Math.PI][randomInt(11)];
    case 3:
      return (Math.random() - 0.5) * 10 ** randomInt(-10, 30);
    case 4:
      return randomKey() + String.fromCharCode(randomInt(0, 0x20));
    case 5:
      return Array.from({ length: randomInt(0, 4) }, () => randomValue(depth + 1));
    default: {
      const o: Record<string, unknown> = {};
      for (let i = randomInt(0, 5); i > 0; i--) o[randomKey()] = randomValue(depth + 1);
      return o;
    }
  }
}

describe('verifier canonical JSON', () => {
  it('matches the application canonicaliser on random documents', () => {
    for (let i = 0; i < 2000; i++) {
      const value = randomValue(0);
      expect(canonicalJson(value)).toBe(canonicalize(value));
    }
  });

  it('matches the RFC 8785 sample', () => {
    const parsed = JSON.parse(
      '{"numbers": [333333333.3333333, 1E30, 4.50, 2e-3, 0.000000000000000000000000001],' +
        ' "string": "\\u20ac$\\u000F\\u000aA\'\\u0042\\u0022\\u005c\\\\\\"\\/", "literals": [null, true, false]}',
    );
    expect(canonicalJson(parsed)).toBe(canonicalize(parsed));
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['undefined', undefined],
    ['a bigint', 2n],
    ['a Date', new Date(0)],
    ['a lone surrogate', 'x\udfff'],
  ])('rejects %s like the application does', (_label, value) => {
    expect(() => canonicalJson(value)).toThrow();
    expect(() => canonicalize(value)).toThrow();
  });
});
