import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decide,
  entryProblem,
  type HereOnlyEntry,
  hereOnly,
  MissingNeedError,
  type Need,
  ROOT,
} from './support/requires';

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

function run(
  env: Record<string, string | undefined>,
  needs: Need[],
  missingNeeds: Need[],
  entries: HereOnlyEntry[] = [entry],
) {
  const lines: string[] = [];
  const result = decide(FILE, needs, {
    env,
    missingOf: (n) => (missingNeeds.includes(n) ? `no ${n} here` : null),
    entries: () => entries,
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

  it('lets a null provedBy excuse a skip only as an accepted exception with an owner', () => {
    const bare: HereOnlyEntry = { ...entry, provedBy: null };
    expect(entryProblem(bare)).toContain('not an accepted exception');
    expect(() => run({ TEMA_CI: '1', TEMA_CI_JOB: 'check' }, ['chromium'], ['chromium'], [bare])).toThrow(
      MissingNeedError,
    );
    const noOwner = {
      ...bare,
      acceptedException: { owner: '', proof: 'x'.repeat(30), recorded: '2026-12-14' },
    };
    expect(entryProblem(noOwner)).toContain('names no owner');
    const noDate = {
      ...bare,
      acceptedException: { owner: 'operator', proof: 'x'.repeat(30), recorded: 'soon' },
    };
    expect(entryProblem(noDate)).toContain('no recorded date');
    const accepted: HereOnlyEntry = {
      ...bare,
      acceptedException: {
        owner: 'deployment operator',
        proof: 'run on the host before deploying',
        recorded: '2026-12-14',
      },
    };
    expect(entryProblem(accepted)).toBeNull();
    const { result, lines } = run(
      { TEMA_CI: '1', TEMA_CI_JOB: 'check' },
      ['chromium'],
      ['chromium'],
      [accepted],
    );
    expect(result).toBe(false);
    expect(lines[0]).toContain('accepted exception owned by deployment operator');
  });

  it('refuses an entry that names no CI job, or is both proved and excepted', () => {
    expect(entryProblem({ ...entry, provedBy: 'nightly' })).toContain('names no CI job');
    expect(
      entryProblem({
        ...entry,
        acceptedException: { owner: 'x-role', proof: 'y'.repeat(30), recorded: '2026-12-14' },
      }),
    ).toContain('not an exception');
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

  it('names a CI job for every entry; only the private co-brand pack and the skeleton are exceptions', () => {
    for (const e of entries) {
      expect(entryProblem(e), `${e.file} ${e.need}`).toBeNull();
      if (e.provedBy === null && e.need === 'private-pack') {
        // The pack never reaches GitHub, so no CI job can run the check: its owner runs it instead.
        expect(e.acceptedException?.owner).toMatch(/operator/);
      } else if (e.provedBy === null) {
        // THROWAWAY until slice 1.9 deletes the skeleton: the hosted runner has no ffmpeg, and the job
        // that will prove the same path in the sandbox image (sandbox-smoke) does not exist yet.
        expect(`${e.file} ${e.need}`).toBe('tests/spike-walking-skeleton.test.ts ffmpeg');
        expect(e.acceptedException?.owner).toMatch(/sandbox-smoke/);
      } else expect(['check', 'e2e', 'compose-smoke']).toContain(e.provedBy);
    }
  });
});
