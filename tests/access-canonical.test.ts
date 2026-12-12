import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { canonicalize } from '../src/modules/audit/canonical';
import { sql } from '../src/platform/db';
import { createTestDatabase, type TestDatabase } from './helpers/test-db';

// Parity of tema.canonical_json (db/migrations/20261212120000_access.sql) with the audit module's
// RFC 8785 serialiser, over the domain the database writes: objects with snake_case keys, arrays,
// printable ASCII strings, safe integers, booleans and null. Values outside it must be refused, never
// serialised differently. The audit tests in tests/access-auth.test.ts and
// tests/access-codes.test.ts then run the independent verifier over bodies the triggers wrote.

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});

afterAll(async () => {
  await t.close();
});

/** tema.canonical_json over each value, in one round trip (as the owner: the function is internal). */
async function dbCanonical(values: unknown[]): Promise<string[]> {
  const texts = values.map((v) => JSON.stringify(v));
  const r = await sql<{ c: string }>`
    select tema.canonical_json(u.x::jsonb) as c
      from unnest(${texts}::text[]) with ordinality as u(x, n)
     order by u.n`.execute(t.owner);
  return r.rows.map((row) => row.c);
}

async function dbRefusal(json: string): Promise<string | undefined> {
  try {
    await sql`select tema.canonical_json(${json}::jsonb)`.execute(t.owner);
    return undefined;
  } catch (error) {
    return (error as { code?: string }).code;
  }
}

// Small deterministic PRNG (mulberry32), so a failure reproduces.
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const KEY_FIRST = 'abcdefghijklmnopqrstuvwxyz';
const KEY_REST = 'abcdefghijklmnopqrstuvwxyz0123456789_';
const EDGE_INTEGERS = [
  0,
  1,
  -1,
  9,
  10,
  -10,
  255,
  1_000_000,
  -2_147_483_648,
  2 ** 31,
  2 ** 32,
  2 ** 53 - 1,
  -(2 ** 53 - 1),
];

function generator(seed: number) {
  const rand = prng(seed);
  const int = (n: number) => Math.floor(rand() * n);
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)] as T;

  const key = () => {
    let k = pick([...KEY_FIRST]);
    const len = int(12);
    for (let i = 0; i < len; i++) k += pick([...KEY_REST]);
    return k;
  };
  const text = () => {
    let s = '';
    const len = int(24);
    for (let i = 0; i < len; i++) s += String.fromCharCode(0x20 + int(0x7f - 0x20));
    return s;
  };
  const integer = () => {
    switch (int(3)) {
      case 0:
        return pick(EDGE_INTEGERS);
      case 1:
        return int(2000) - 1000;
      default:
        return Math.trunc((rand() * 2 - 1) * Number.MAX_SAFE_INTEGER);
    }
  };
  const value = (depth: number): unknown => {
    const kind = depth >= 4 ? int(4) : int(6);
    switch (kind) {
      case 0:
        return null;
      case 1:
        return rand() < 0.5;
      case 2:
        return integer();
      case 3:
        return text();
      case 4: {
        const arr: unknown[] = [];
        const n = int(5);
        for (let i = 0; i < n; i++) arr.push(value(depth + 1));
        return arr;
      }
      default: {
        const obj: Record<string, unknown> = {};
        const n = int(6);
        for (let i = 0; i < n; i++) obj[key()] = value(depth + 1);
        return obj;
      }
    }
  };
  return { value, key };
}

describe('tema.canonical_json is RFC 8785 over the database domain', () => {
  it('matches canonicalize on hand-picked values', async () => {
    const values: unknown[] = [
      null,
      true,
      false,
      0,
      7,
      -7,
      Number.MAX_SAFE_INTEGER,
      -Number.MAX_SAFE_INTEGER,
      '',
      'plain',
      'quote " backslash \\ slash / tilde ~ space  ',
      '<script>&amp;</script>',
      [],
      {},
      [[]],
      { a: {} },
      // Key order is by UTF-16 code unit: digits < underscore < lower-case letters.
      { ab: 1, a_b: 2, a1: 3, a: 4, b: 5, a0: 6, a_: 7 },
      { z: [3, 2, 1], y: { b: null, a: [true, false] } },
      {
        v: 1,
        company_id: '0193b3c2-7a9e-7f00-8000-0000000000aa',
        action: 'auth.two_factor_enabled',
        actor_id: null,
        actor_role: 'system',
        subject_type: 'user',
        subject_id: '0193b3c2-7a9e-7f00-8000-0000000000bb',
        before: { two_factor_enabled: false },
        after: { two_factor_enabled: true },
        request_id: 'req-1:a.b_c',
      },
      {
        after: {
          kind: 'external',
          sponsor_id: '0193b3c2-7a9e-7f00-8000-0000000000cc',
          locale: 'kk',
          text_version: 'draft-2026-12-12',
          granted: false,
          max_confidentiality: 3,
          failed_attempts: 5,
          lock_seconds: 900,
        },
      },
    ];
    expect(await dbCanonical(values)).toEqual(values.map((v) => canonicalize(v)));
  });

  it('matches canonicalize on 500 generated values', async () => {
    const g = generator(0x7e3a);
    const values = Array.from({ length: 500 }, () => g.value(0));
    const fromDb = await dbCanonical(values);
    for (let i = 0; i < values.length; i++)
      expect(fromDb[i], JSON.stringify(values[i])).toBe(canonicalize(values[i]));
  });

  it('matches canonicalize on wide objects with generated keys', async () => {
    const g = generator(0x51ab);
    const values = Array.from({ length: 50 }, () => {
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < 40; i++) obj[g.key()] = i;
      return obj;
    });
    expect(await dbCanonical(values)).toEqual(values.map((v) => canonicalize(v)));
  });

  it.each([
    ['a non-ASCII string', '"Алматы"'],
    ['an accented string', '"café"'],
    ['a newline', '"a\\nb"'],
    ['a tab', '"a\\tb"'],
    ['DEL', '"\\u007f"'],
    ['a fraction', '1.5'],
    ['a trailing-zero decimal', '1.0'],
    ['an unsafe integer', '9007199254740992'],
    ['a negative unsafe integer', '-9007199254740992'],
    ['a long integer', '123456789012345678901234567890'],
    ['a camelCase key', '{"twoFactor": true}'],
    ['a key starting with a digit', '{"1a": 1}'],
    ['a key with a dash', '{"a-b": 1}'],
    ['an empty key', '{"": 1}'],
    ['a nested bad value', '{"a": [1, {"b": "é"}]}'],
  ])('refuses %s', async (_label, json) => {
    expect(await dbRefusal(json)).toBe('22023');
  });

  it('agrees with ECMAScript where jsonb normalises a number first (exponent, negative zero)', async () => {
    const r = await sql<{ e: string; f: string; z: string }>`
      select tema.canonical_json('1e3'::jsonb) as e, tema.canonical_json('1.5e1'::jsonb) as f,
             tema.canonical_json('-0'::jsonb) as z`.execute(t.owner);
    expect(r.rows[0]).toEqual({ e: canonicalize(1e3), f: canonicalize(15), z: canonicalize(-0) });
  });

  it('is not callable by the application or authentication roles', async () => {
    for (const db of [t.app, t.auth]) {
      await expect(sql`select tema.canonical_json('{}'::jsonb)`.execute(db)).rejects.toMatchObject({
        code: '42501',
      });
    }
  });
});
