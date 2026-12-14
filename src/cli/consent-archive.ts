import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { consentTextVersion, parseConsentTextVersion } from '../modules/access/consent-text';
import { ACCESS_DEFAULTS } from '../modules/access/settings';

// `pnpm consent:archive` keeps a copy of the consent wording of the current consent text version
// (ACCESS_DEFAULTS.consentTextVersion) in src/modules/access/consent-versions/<version>.json.
// Archived versions are never rewritten: when the wording changes, set a new version first. A new file
// starts with every review record at machine_draft and the legal review pending; a reviewer's sign-off
// is recorded by editing those records only (they are outside the hash), never the texts.

function main(): number {
  const version = ACCESS_DEFAULTS.consentTextVersion;
  const entry = consentTextVersion(version);
  const dir = path.join(process.cwd(), 'src', 'modules', 'access', 'consent-versions');
  const file = path.join(dir, `${version}.json`);
  if (existsSync(file)) {
    const stored = parseConsentTextVersion(JSON.parse(readFileSync(file, 'utf8')));
    if (stored.sha256 === entry.sha256) {
      process.stdout.write(`consent:archive: version ${version} is archived and matches the catalogs.\n`);
      return 0;
    }
    process.stderr.write(
      `consent:archive: the consent texts changed after version ${version} was archived. Set a new ` +
        'ACCESS_DEFAULTS.consentTextVersion in src/modules/access/settings.ts, then run this again.\n',
    );
    return 1;
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, `${JSON.stringify(entry, null, 2)}\n`);
  process.stdout.write(
    `consent:archive wrote ${path.relative(process.cwd(), file)} (sha256 ${entry.sha256}).\n`,
  );
  return 0;
}

process.exitCode = main();
