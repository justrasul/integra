import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { decide, type HereOnlyEntry, hereOnly, MissingNeedError, type Need, ROOT } from './support/requires';

// tests/support/requires.ts (docs/plans/stage-1.md §F.0): a missing need skips with the reason printed;
// in CI it throws unless tests/support/here-only.json declares the file and need for another job.

const FILE = 'tests/example.test.ts';
const entry: HereOnlyEntry = {
  file: FILE,
  need: 'chromium',
  test: 'the example block',
  provedBy: 'e2e',
  reason: 'fictional entry for this test',
};

function run(env: Record<string, string | undefined>, needs: Need[], missingNeeds: Need[]) {
  const lines: string[] = [];
  const result = decide(FILE, needs, {
    env,
    missingOf: (n) => (missingNeeds.includes(n) ? `no ${n} here` : null),
    entries: () => [entry],
    warn: (l) => lines.push(l),
  });
  return { result, lines };
}

describe('requires()', () => {
  it('is true and silent when every need is met', () => {
    expect(run({}, ['chromium', 'root'], [])).toEqual({ result: true, lines: [] });
  });

  it('skips with the reason printed when a need is missing outside CI', () => {
    const { result, lines } = run({}, ['root', 'tesseract'], ['tesseract']);
    expect(result).toBe(false);
    expect(lines).toEqual([`[requires] ${FILE}: skipped (tesseract: no tesseract here)`]);
  });

  it('throws in CI for a need the here-only list does not declare', () => {
    expect(() => run({ TEMA_CI: '1' }, ['tesseract'], ['tesseract'])).toThrow(MissingNeedError);
  });

  it('skips in CI for a declared need, and names the job that proves it', () => {
    const { result, lines } = run({ TEMA_CI: '1', TEMA_CI_JOB: 'check' }, ['chromium'], ['chromium']);
    expect(result).toBe(false);
    expect(lines[0]).toContain('declared here-only, proved by e2e');
  });

  it('throws in the job the entry names as its proof', () => {
    expect(() => run({ TEMA_CI: '1', TEMA_CI_JOB: 'e2e' }, ['chromium'], ['chromium'])).toThrow(
      MissingNeedError,
    );
  });
});

describe('tests/support/here-only.json', () => {
  const entries = hereOnly();

  it('declares only existing test files that call requires() with that need', () => {
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      const text = readFileSync(path.join(ROOT, e.file), 'utf8');
      expect(text, `${e.file} ${e.need}`).toContain(`requires('${e.need}')`);
      expect(text, `${e.file}: ${e.test}`).toContain(e.test);
      expect(e.reason.length, e.file).toBeGreaterThan(20);
    }
  });

  it('names a CI job for every entry except the private co-brand pack, which never reaches GitHub', () => {
    for (const e of entries) {
      if (e.provedBy === null) expect(e.need, e.file).toBe('private-pack');
      else expect(['check', 'e2e', 'compose-smoke']).toContain(e.provedBy);
    }
  });
});
