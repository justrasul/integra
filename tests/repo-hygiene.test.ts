import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRIVATE_PACK_FILE, requires } from './support/requires';

// Repository hygiene, over every file git would commit: tracked files and new files that are not
// git-ignored. Failures name only file and line, never the matched text, so a private name found by
// the last check is not printed into a log.
//
// 1. No absolute home-directory path (/home/<user>/…, /Users/<user>/…): it leaks the machine's user
//    or checkout name, which can be a real person's or company's name (CLAUDE.md rule 6). Write paths
//    relative to the repository instead.
// 2. No literal bidirectional control characters or byte-order marks in code ("Trojan Source",
//    CVE-2021-42574): they make code read differently from what it does. Write escapes (\u202E) or
//    use the named constants of src/modules/i18n/bidi.ts. The pseudo-locale catalogs under locales/
//    are generated data that legitimately hold them, and prose may quote them.
// 3. Locally, when the git-ignored co-brand pack docs/private/brand/cobrand.json exists: its brand
//    name does not appear as a word in any file (CLAUDE.md rule 6). Skipped where the pack is absent
//    (CI).

const ROOT = path.resolve(import.meta.dirname, '..');

function repoFiles(): string[] {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return [...new Set(out.split('\0').filter(Boolean))].filter((file) => {
    const full = path.join(ROOT, file);
    return existsSync(full) && statSync(full).isFile();
  });
}

/** Text files with their lines; binary files (a NUL byte in the first 8 KB) are left out. */
function textFiles(): { file: string; lines: string[] }[] {
  const result: { file: string; lines: string[] }[] = [];
  for (const file of repoFiles()) {
    const bytes = readFileSync(path.join(ROOT, file));
    if (bytes.subarray(0, 8192).includes(0)) continue;
    result.push({ file, lines: bytes.toString('utf8').split('\n') });
  }
  return result;
}

function hits(files: { file: string; lines: string[] }[], pattern: RegExp): string[] {
  const found: string[] = [];
  for (const { file, lines } of files) {
    lines.forEach((line, index) => {
      if (pattern.test(line)) found.push(`${file}:${index + 1}`);
    });
  }
  return found;
}

const files = textFiles();

const HOME_PATH = /\/(?:home|Users)\/[A-Za-z0-9._-]+\//;
// Embeddings, overrides and isolates, the directional marks (LRM, RLM, ALM), and the byte-order mark.
const BIDI_OR_BOM = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C\uFEFF]/;
const CODE_FILE = /\.(?:[cm]?[jt]sx?|css|sql|ya?ml|sh|json|html)$/;

describe('repository hygiene', () => {
  it('checks a plausible set of files', () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.file === 'CLAUDE.md')).toBe(true);
  });

  it('has no absolute home-directory paths', () => {
    expect(hits(files, HOME_PATH)).toEqual([]);
  });

  it('has no literal bidirectional control characters or byte-order marks in code', () => {
    const code = files.filter((f) => CODE_FILE.test(f.file) && !f.file.startsWith('locales/'));
    expect(code.length).toBeGreaterThan(50);
    expect(hits(code, BIDI_OR_BOM)).toEqual([]);
  });

  // Runs only where the private pack is present (declared in tests/support/here-only.json).
  const packFile = PRIVATE_PACK_FILE;
  it.skipIf(!requires('private-pack'))(
    'does not name the parent brand of the private co-brand pack anywhere (local check)',
    () => {
      const name = String(
        (JSON.parse(readFileSync(packFile, 'utf8')) as { name?: unknown }).name ?? '',
      ).trim();
      expect(name.length).toBeGreaterThan(0);
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const word = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
      expect(hits(files, word)).toEqual([]);
    },
  );
});
