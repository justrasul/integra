import { describe, expect, it } from 'vitest';
import { checkAnchors } from './anchors';
import { sha256Hex, shortCodeOf } from './crypto';
import { ProblemLog } from './types';

// An anchor body that the canonicaliser refuses must be reported, not crash the verifier (review
// finding audit-verifier-crash-lone-surrogate): the auditor still gets the full report.

describe('checkAnchors', () => {
  it('reports a body with a lone surrogate escape as not canonical instead of throwing', () => {
    const body = '{"created_at":"\\ud800","heads":[],"prev_root_hash":null,"read_batches":[],"v":1}';
    const root = sha256Hex(body);
    const problems = new ProblemLog(100);
    expect(() =>
      checkAnchors([{ id: '1', body, root_hash: root, short_code: shortCodeOf(root) }], problems),
    ).not.toThrow();
    expect(problems.listed.map((p) => p.code)).toContain('anchor.body_not_canonical');
  });
});
