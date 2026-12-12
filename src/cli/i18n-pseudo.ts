import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readLocalesDir } from '../modules/i18n/tooling/files';
import { planPseudoLocales, planSources } from '../modules/i18n/tooling/generate';
import { PSEUDO_LOCALES } from '../modules/i18n/tooling/pseudo';

// `pnpm i18n:pseudo` regenerates every derived i18n file:
//   locales/en-XA, locales/ar-XB          pseudo-locales built from the English catalogs
//   src/modules/i18n/catalogs.generated.ts the static import map of all catalogs
//   src/modules/i18n/fonts.css            self-hosted @font-face rules
// Run it after adding or changing any catalog or locale; `pnpm i18n:lint` fails while it is stale.

function main(): void {
  const cwd = process.cwd();
  const localesRoot = path.join(cwd, 'locales');
  const disk = readLocalesDir(localesRoot);

  const written: string[] = [];
  for (const spec of PSEUDO_LOCALES) {
    // Start from an empty directory so removed namespaces do not linger.
    rmSync(path.join(localesRoot, spec.tag), { recursive: true, force: true });
  }
  for (const file of planPseudoLocales(disk)) {
    const target = path.join(localesRoot, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, file.content);
    written.push(path.relative(cwd, target));
  }
  for (const file of planSources(cwd, disk)) {
    writeFileSync(path.join(cwd, file.path), file.content);
    written.push(file.path);
  }

  const biome = spawnSync(path.join(cwd, 'node_modules', '.bin', 'biome'), ['check', '--write', ...written], {
    cwd,
    encoding: 'utf8',
  });
  if (biome.status !== 0) {
    process.stderr.write(`biome could not format the generated files:\n${biome.stdout}${biome.stderr}`);
    process.exit(1);
  }
  process.stdout.write(
    `i18n:pseudo wrote ${written.length} files (${PSEUDO_LOCALES.map((s) => s.tag).join(', ')}, import map, fonts.css).\n`,
  );
}

main();
