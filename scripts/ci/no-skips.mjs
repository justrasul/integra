#!/usr/bin/env node
// Last step of a CI job (docs/plans/stage-1.md §F.0): fails when the job's test reports contain a skipped
// test that tests/support/here-only.json does not declare for another job.
//
//   node scripts/ci/no-skips.mjs --job check --vitest test-results/vitest.json
//   node scripts/ci/no-skips.mjs --job e2e --playwright test-results/e2e-report.json --vitest …
//
// Reads Vitest's JSON reporter output (`--reporter=json --outputFile.json=<file>`) and Playwright's
// (`['json', { outputFile }]`). A declared entry matches by file and by the test's full name containing the
// entry's `test`; an entry whose `provedBy` is this job does not excuse the skip here, because this is the
// job that proves it. A missing report, or one with no tests, fails too: a step that ran nothing is not a
// pass. Every entry must name a CI job (`provedBy`), or be an accepted exception: `provedBy: null` with
// `acceptedException` naming its owner (a role), where and how the check is proved instead, and the date
// it was recorded. Any other entry fails the step, whether or not a test skipped (review of slice 1.1).
// Plain Node.js, no dependencies.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIPPED = new Set(['skipped', 'pending', 'todo', 'disabled']);

/** CI jobs that can prove a here-only entry (.github/workflows/ci.yml). */
export const CI_JOBS = ['check', 'e2e', 'compose-smoke'];
const DATE_RE = /^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/;

/**
 * Why a here-only entry is not valid, or null. The same rule as entryProblem in
 * tests/support/requires.ts; tests/no-skips.test.ts and tests/requires.test.ts hold both to it.
 */
export function entryProblem(entry) {
  const where = `${entry?.file ?? '(no file)'} ${entry?.need ?? '(no need)'}`;
  if (!entry || typeof entry !== 'object') return 'an entry is not an object';
  if (entry.provedBy === null) {
    const x = entry.acceptedException;
    if (!x || typeof x !== 'object') {
      return `${where}: provedBy is null but the entry is not an accepted exception (acceptedException with owner, proof, recorded)`;
    }
    if (typeof x.owner !== 'string' || x.owner.trim().length < 3) return `${where}: the accepted exception names no owner`;
    if (typeof x.proof !== 'string' || x.proof.trim().length < 20) return `${where}: the accepted exception says not where it is proved`;
    if (typeof x.recorded !== 'string' || !DATE_RE.test(x.recorded)) return `${where}: the accepted exception has no recorded date (YYYY-MM-DD)`;
    return null;
  }
  if (!CI_JOBS.includes(entry.provedBy)) return `${where}: provedBy names no CI job (${CI_JOBS.join(', ')})`;
  if (entry.acceptedException !== undefined) return `${where}: a CI job proves it, so it is not an exception`;
  return null;
}

const rel = (file) => path.relative(ROOT, path.resolve(ROOT, file)).split(path.sep).join('/');

/** Skipped tests of a Vitest JSON report, and how many tests it holds. */
export function vitestSkips(report) {
  const skips = [];
  let total = 0;
  for (const file of report.testResults ?? []) {
    for (const t of file.assertionResults ?? []) {
      total += 1;
      if (SKIPPED.has(t.status)) skips.push({ file: rel(file.name), name: t.fullName ?? t.title });
    }
  }
  return { total, skips };
}

/** Skipped tests of a Playwright JSON report, and how many tests it holds. */
export function playwrightSkips(report) {
  const skips = [];
  let total = 0;
  const rootDir = report.config?.rootDir ?? ROOT;
  const walk = (suite, trail) => {
    const titles = suite.title && !suite.file?.endsWith(suite.title) ? [...trail, suite.title] : trail;
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests ?? []) {
        total += 1;
        if (t.status === 'skipped') {
          skips.push({
            file: rel(path.join(rootDir, spec.file ?? suite.file ?? '')),
            name: [...titles, spec.title, t.projectName ? `[${t.projectName}]` : ''].filter(Boolean).join(' '),
          });
        }
      }
    }
    for (const child of suite.suites ?? []) walk(child, titles);
  };
  for (const suite of report.suites ?? []) walk(suite, []);
  return { total, skips };
}

/** Splits skips into those the here-only list excuses for this job and those it does not. */
export function judge(skips, entries, job) {
  const allowed = [];
  const refused = [];
  for (const s of skips) {
    // An entry that breaks the rules excuses nothing.
    const entry = entries.find((e) => entryProblem(e) === null && e.file === s.file && s.name.includes(e.test));
    if (entry && entry.provedBy !== job) allowed.push({ ...s, entry });
    else refused.push({ ...s, entry: entry ?? null });
  }
  return { allowed, refused };
}

function parseArgs(argv) {
  const out = { job: null, vitest: [], playwright: [], hereOnly: path.join(ROOT, 'tests', 'support', 'here-only.json') };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--job') out.job = value;
    else if (flag === '--vitest') out.vitest.push(value);
    else if (flag === '--playwright') out.playwright.push(value);
    else if (flag === '--here-only') out.hereOnly = value;
    else throw new Error(`unknown argument ${flag}`);
  }
  if (!out.job) throw new Error('--job is required');
  if (out.vitest.length + out.playwright.length === 0) throw new Error('give at least one --vitest or --playwright report');
  return out;
}

export function main(argv) {
  const args = parseArgs(argv);
  const entries = JSON.parse(readFileSync(args.hereOnly, 'utf8'));
  const problems = [];
  if (!Array.isArray(entries)) throw new Error(`${args.hereOnly} is not a list`);
  for (const e of entries) {
    const problem = entryProblem(e);
    if (problem) problems.push(`here-only list: ${problem}`);
  }
  const skips = [];
  const reports = [
    ...args.vitest.map((f) => ({ f, read: vitestSkips })),
    ...args.playwright.map((f) => ({ f, read: playwrightSkips })),
  ];
  for (const { f, read } of reports) {
    let report;
    try {
      report = JSON.parse(readFileSync(f, 'utf8'));
    } catch (error) {
      problems.push(`${f}: no readable test report (${error.code ?? error.message})`);
      continue;
    }
    const r = read(report);
    if (r.total === 0) problems.push(`${f}: the report holds no tests`);
    console.log(`${f}: ${r.total} tests, ${r.skips.length} skipped`);
    skips.push(...r.skips);
  }
  const { allowed, refused } = judge(skips, entries, args.job);
  for (const a of allowed) {
    const by = a.entry.provedBy ?? `no CI job; accepted exception owned by ${a.entry.acceptedException.owner}`;
    console.log(`  declared here-only (proved by ${by}): ${a.file} > ${a.name}`);
  }
  for (const r of refused) {
    const why = r.entry ? `job ${args.job} is the one that must run it` : 'not declared in tests/support/here-only.json';
    problems.push(`skipped: ${r.file} > ${r.name} (${why})`);
  }
  for (const p of problems) console.log(`::error::${p}`);
  return problems.length === 0 ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 2;
  }
}
