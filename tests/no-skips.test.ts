import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// scripts/ci/no-skips.mjs, the last step of the CI jobs (docs/plans/stage-1.md §F.0): a skipped test
// fails the job unless tests/support/here-only.json declares it for another job. Fictional reports.

const ROOT = path.resolve(import.meta.dirname, '..');
const dir = mkdtempSync(path.join(tmpdir(), 'no-skips-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const HERE_ONLY = [
  { file: 'tests/a.test.ts', need: 'chromium', test: 'browser block', provedBy: 'e2e', reason: 'fictional' },
  {
    file: 'tests/b.test.ts',
    need: 'private-pack',
    test: 'pack check',
    provedBy: null,
    reason: 'fictional',
    acceptedException: {
      owner: 'deployment operator',
      proof: 'run where the pack is, fictional',
      recorded: '2026-12-14',
    },
  },
];

function write(name: string, body: unknown): string {
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify(body));
  return file;
}

function vitest(tests: { file: string; name: string; status: string }[]) {
  const byFile = new Map<string, { fullName: string; status: string }[]>();
  for (const t of tests)
    byFile.set(t.file, [...(byFile.get(t.file) ?? []), { fullName: t.name, status: t.status }]);
  return {
    testResults: [...byFile].map(([file, assertionResults]) => ({
      name: path.join(ROOT, file),
      assertionResults,
    })),
  };
}

function run(job: string, args: string[], entries: unknown[] = HERE_ONLY) {
  const hereOnly = write('here-only.json', entries);
  const r = spawnSync(
    process.execPath,
    ['scripts/ci/no-skips.mjs', '--job', job, '--here-only', hereOnly, ...args],
    { cwd: ROOT, encoding: 'utf8' },
  );
  return { status: r.status, out: r.stdout + r.stderr };
}

describe('the no-skip step', () => {
  const passing = { file: 'tests/a.test.ts', name: 'other test', status: 'passed' };

  it('passes a report with no skipped test', () => {
    expect(run('check', ['--vitest', write('ok.json', vitest([passing]))]).status).toBe(0);
  });

  it('fails on a skipped test the list does not declare', () => {
    const report = write(
      'skip.json',
      vitest([passing, { file: 'tests/c.test.ts', name: 'x', status: 'skipped' }]),
    );
    const r = run('check', ['--vitest', report]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('not declared in tests/support/here-only.json');
  });

  it('accepts a declared skip in another job and prints it, but not in the job that proves it', () => {
    const report = write(
      'declared.json',
      vitest([passing, { file: 'tests/a.test.ts', name: 'browser block shows the card', status: 'skipped' }]),
    );
    const check = run('check', ['--vitest', report]);
    expect(check.status).toBe(0);
    expect(check.out).toContain('declared here-only (proved by e2e)');
    expect(run('e2e', ['--vitest', report]).status).toBe(1);
  });

  it('accepts a skip excused by an accepted exception and names its owner', () => {
    const report = write(
      'exception.json',
      vitest([passing, { file: 'tests/b.test.ts', name: 'pack check runs', status: 'skipped' }]),
    );
    const r = run('check', ['--vitest', report]);
    expect(r.status).toBe(0);
    expect(r.out).toContain('accepted exception owned by deployment operator');
  });

  it('fails on a null provedBy that is not an accepted exception with an owner, skip or no skip', () => {
    // Before the review of slice 1.1 this entry excused the skip (exit 0, "proved by no CI job").
    const bare = [{ ...HERE_ONLY[1], acceptedException: undefined }];
    const skipped = write(
      'bare.json',
      vitest([passing, { file: 'tests/b.test.ts', name: 'pack check runs', status: 'skipped' }]),
    );
    const r = run('check', ['--vitest', skipped], bare);
    expect(r.status).toBe(1);
    expect(r.out).toContain('provedBy is null but the entry is not an accepted exception');
    expect(r.out).toContain('not declared in tests/support/here-only.json');
    expect(run('check', ['--vitest', write('clean.json', vitest([passing]))], bare).status).toBe(1);
    const noOwner = [
      { ...HERE_ONLY[1], acceptedException: { proof: 'somewhere, fictional', recorded: '2026-12-14' } },
    ];
    expect(run('check', ['--vitest', skipped], noOwner).out).toContain('names no owner');
    const unknownJob = [{ ...HERE_ONLY[0], provedBy: 'nightly' }];
    expect(run('check', ['--vitest', write('clean2.json', vitest([passing]))], unknownJob).status).toBe(1);
  });

  it('holds the repository list to the rule', () => {
    const r = spawnSync(
      process.execPath,
      ['scripts/ci/no-skips.mjs', '--job', 'check', '--vitest', write('repo.json', vitest([passing]))],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(r.stdout + r.stderr).not.toContain('here-only list:');
    expect(r.status).toBe(0);
  });

  it('counts todo and pending as skipped', () => {
    for (const status of ['todo', 'pending']) {
      const report = write(`${status}.json`, vitest([{ file: 'tests/c.test.ts', name: 'x', status }]));
      expect(run('check', ['--vitest', report]).status, status).toBe(1);
    }
  });

  it('fails on a missing report and on one with no tests', () => {
    expect(run('check', ['--vitest', path.join(dir, 'absent.json')]).status).toBe(1);
    expect(run('check', ['--vitest', write('empty.json', { testResults: [] })]).status).toBe(1);
  });

  it('reads a Playwright report, nested describe blocks included', () => {
    const report = write('pw.json', {
      config: { rootDir: path.join(ROOT, 'e2e') },
      suites: [
        {
          title: 'demo.spec.ts',
          file: 'demo.spec.ts',
          specs: [
            { title: 'runs', file: 'demo.spec.ts', tests: [{ status: 'expected', projectName: 'chromium' }] },
          ],
          suites: [
            {
              title: 'group',
              file: 'demo.spec.ts',
              specs: [
                {
                  title: 'skips',
                  file: 'demo.spec.ts',
                  tests: [{ status: 'skipped', projectName: 'chromium' }],
                },
              ],
            },
          ],
        },
      ],
    });
    const r = run('e2e', ['--playwright', report]);
    expect(r.status).toBe(1);
    expect(r.out).toContain('e2e/demo.spec.ts > group skips');
  });
});
