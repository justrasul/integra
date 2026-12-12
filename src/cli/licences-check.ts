// Fails when any installed package has a licence outside the policy in licences.allow.json.
//   pnpm licences:check
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

interface Policy {
  accepted: string[];
  exceptions: Record<string, { licence: string; reason: string }>;
}
interface Entry {
  name: string;
  versions: string[];
  license: string;
}

const policy = JSON.parse(readFileSync('licences.allow.json', 'utf8')) as Policy;
const accepted = new Set(policy.accepted);

/** Evaluates a simple SPDX expression: OR needs one accepted side, AND needs all. */
export function isAccepted(expression: string): boolean {
  const e = expression.trim().replace(/^\((.*)\)$/, '$1');
  if (/\sOR\s/.test(e)) return e.split(/\sOR\s/).some(isAccepted);
  if (/\sAND\s/.test(e)) return e.split(/\sAND\s/).every(isAccepted);
  return accepted.has(e);
}

const raw = execFileSync('pnpm', ['licenses', 'list', '--json'], {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
});
const byLicence = JSON.parse(raw) as Record<string, Entry[]>;

const problems: string[] = [];
let checked = 0;
for (const [licence, entries] of Object.entries(byLicence)) {
  for (const entry of entries) {
    checked += 1;
    if (isAccepted(licence)) continue;
    const exception = policy.exceptions[entry.name];
    if (exception && exception.licence === licence) continue;
    problems.push(`${entry.name}@${entry.versions.join(',')}: ${licence}`);
  }
}

for (const name of Object.keys(policy.exceptions)) {
  const present = Object.values(byLicence).some((entries) => entries.some((e) => e.name === name));
  if (!present) console.warn(`note: exception for ${name} is no longer needed`);
}

if (problems.length > 0) {
  console.error(`Licence check failed for ${problems.length} package(s):`);
  for (const p of problems) console.error(`  ${p}`);
  console.error('Add a reviewed exception to licences.allow.json or remove the dependency.');
  process.exit(1);
}
console.log(`Licence check passed: ${checked} packages.`);
