import { formatReport, lintI18n } from '../modules/i18n/tooling/lint';

// `pnpm i18n:lint`: checks catalogs, the locale registry, generated files, hard-coded strings in
// components and display text in migrations and server modules (rules in
// src/modules/i18n/tooling/lint.ts). Exit code 1 when there is any error;
// warnings are printed but do not fail the build.

function main(): void {
  const result = lintI18n({ cwd: process.cwd() });
  const report = formatReport(result);
  if (result.errors > 0) {
    process.stderr.write(report);
    process.exitCode = 1;
  } else {
    process.stdout.write(report);
  }
}

main();
