import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EXAMPLE_BRAND,
  EXAMPLE_NAVY_PNG,
  EXAMPLE_PACK_JSON,
  EXAMPLE_WHITE_PNG,
} from '../../tests/helpers/cobrand-pack';
import { STATE_DIR } from './env';

// The co-brand pack of the end-to-end servers: the fictional "Example Holding" (CLAUDE.md rule 6),
// written into the git-ignored .data/e2e/ before each server starts, so the run sees the lockup and
// the logo route as a deployment with TEMA_COBRAND_DIR does.
//   pnpm exec tsx e2e/support/cobrand.ts      writes it (both server commands in playwright.config.ts)

/** Absolute, as the server's working directory may differ (docs/OPERATIONS.md). */
export const E2E_COBRAND_DIR = path.join(STATE_DIR, 'cobrand');

export { EXAMPLE_BRAND as E2E_BRAND };

/** Intrinsic size of the logo for dark surfaces, which every current header uses. */
export const E2E_ON_DARK_SIZE = { width: 120, height: 30 } as const;

const FILES: Record<string, Buffer> = {
  'cobrand.json': Buffer.from(JSON.stringify(EXAMPLE_PACK_JSON, null, 2)),
  'example-navy.png': EXAMPLE_NAVY_PNG,
  'example-white.png': EXAMPLE_WHITE_PNG,
};

/**
 * Writes the pack. A file that already holds the same bytes is left alone, and a changed one is
 * replaced in one rename, so a server that is starting never reads half a file.
 */
export function writeE2eCoBrandPack(): string {
  mkdirSync(E2E_COBRAND_DIR, { recursive: true });
  for (const [name, bytes] of Object.entries(FILES)) {
    const file = path.join(E2E_COBRAND_DIR, name);
    try {
      if (readFileSync(file).equals(bytes)) continue;
    } catch {
      // Not there yet.
    }
    const temporary = `${file}.${process.pid}.tmp`;
    writeFileSync(temporary, bytes, { mode: 0o444 });
    renameSync(temporary, file);
  }
  return E2E_COBRAND_DIR;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.stdout.write(`e2e co-brand pack: ${writeE2eCoBrandPack()}\n`);
}
