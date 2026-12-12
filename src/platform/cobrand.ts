import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { env } from './env';
import { logger } from './logger';

// Co-brand pack: "TEMA · Powered by <parent brand>" (docs/OWNER_DECISIONS.md, 2026-12-12).
//
// The parent brand's name and logo are deployment data (CLAUDE.md rule 6): they reach the app only
// through TEMA_COBRAND_DIR, a directory mounted read-only that holds
//
//   cobrand.json   { "name": "…", "logo": { "onLight": "<file>", "onDark": "<file>" }, "prototype": {…} }
//   <logo files>   PNG, at most 512 KB each
//
// The pack is read and validated once per process (at start-up, from src/instrumentation.ts). Any
// problem with it, an invalid file or one this process may not read, stops the server with a
// message that says what to fix. Logo bytes are kept in memory: the logo route serves them from here
// and never touches the file system. Other keys of cobrand.json (for example "prototype", read by the
// clickable prototype) are ignored.
//
// Logos are PNG only. SVG is refused: a vector file can carry scripts, style sheets, animations and
// links, and telling a safe SVG from an unsafe one takes a full XML parser with an allow-list, not a
// few regular expressions. The parent brand supplies PNG; a vector-only logo is exported to PNG at
// three times its display height (at least 66 px high) before it goes into the pack.

export const COBRAND_FILE = 'cobrand.json';
export const COBRAND_LOGO_MAX_BYTES = 512 * 1024;
export const COBRAND_NAME_MAX = 80;

/** The two logo variants: for light surfaces (dark logo) and for dark surfaces (light logo). */
export const LOGO_VARIANTS = ['on-light', 'on-dark'] as const;
export type LogoVariant = (typeof LOGO_VARIANTS)[number];

export type LogoContentType = 'image/png';

export interface CoBrandLogo {
  contentType: LogoContentType;
  bytes: Buffer;
  /** First 16 hex digits of the SHA-256 of the bytes: the ETag and the cache-busting URL part. */
  hash: string;
  /** Intrinsic size, so the page can reserve the logo's box before it loads. */
  width: number;
  height: number;
}

export interface CoBrand {
  name: string;
  logos: Partial<Record<LogoVariant, CoBrandLogo>>;
}

export class CoBrandConfigError extends Error {
  constructor(dir: string, problem: string) {
    super(`Invalid co-brand pack in TEMA_COBRAND_DIR=${dir}: ${problem}`);
    this.name = 'CoBrandConfigError';
  }
}

export function isLogoVariant(value: string): value is LogoVariant {
  return (LOGO_VARIANTS as readonly string[]).includes(value);
}

/** Where the page loads a logo from; the hash changes whenever the file does. */
export function coBrandLogoUrl(variant: LogoVariant, logo: Pick<CoBrandLogo, 'hash'>): string {
  return `/cobrand/logo/${variant}?v=${logo.hash}`;
}

// A plain file name: no directory part, no leading dot, nothing a shell or a path could misread.
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// Control characters and the explicit bidirectional embeddings, overrides and isolates (U+202A to
// U+202E, U+2066 to U+2069); the interface isolates the name itself. Escapes, never the characters
// themselves: a literal bidirectional control in source code hides what the code says.
const FORBIDDEN_IN_NAME = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

/** What the operator does when a file in the pack cannot be read (docs/OPERATIONS.md). */
const MAKE_READABLE = 'make the directory 0555 and the files 0444';

const logoFile = z
  .string()
  .regex(FILE_NAME, 'must be a plain file name inside the pack directory (letters, digits, ".", "_", "-")')
  .refine(
    (name) => /\.png$/i.test(name),
    'must end in .png (SVG and other formats are not accepted; export the logo as PNG at least 66 px high)',
  );

const packSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'must not be empty')
    .max(COBRAND_NAME_MAX, `must be at most ${COBRAND_NAME_MAX} characters`)
    .refine((name) => !FORBIDDEN_IN_NAME.test(name), 'must not contain control characters'),
  logo: z
    .object({
      onLight: logoFile.optional(),
      onDark: logoFile.optional(),
    })
    .optional(),
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngSize(bytes: Buffer): { width: number; height: number } | null {
  // Signature, then the IHDR chunk: length (4), type (4), width (4), height (4).
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (bytes.toString('latin1', 12, 16) !== 'IHDR') return null;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The error code of a failed file-system call (EACCES, ENOENT, …), or its message. */
function errorCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string') return code;
  return error instanceof Error ? error.message : String(error);
}

function isMissing(error: unknown): boolean {
  const code = errorCode(error);
  return code === 'ENOENT' || code === 'ENOTDIR';
}

/**
 * Path of a file in the pack, or null when the directory has no entry of that name. The name is
 * looked up in the directory listing on purpose: the bundler's file tracer resolves a constant such
 * as `path.join(dir, 'cobrand.json')`, even through a helper, to every cobrand.json in the
 * repository and would copy a local git-ignored pack (deployment data) into the standalone build.
 */
function packFile(realDir: string, entries: readonly string[], name: string): string | null {
  const entry = entries.find((candidate) => candidate === name);
  return entry === undefined ? null : path.join(realDir, entry);
}

function readLogo(
  dir: string,
  realDir: string,
  entries: readonly string[],
  field: string,
  fileName: string,
): CoBrandLogo {
  const fail = (problem: string) => new CoBrandConfigError(dir, `logo.${field} "${fileName}" ${problem}`);
  const unreadable = (error: unknown) => fail(`cannot be read (${errorCode(error)}); ${MAKE_READABLE}`);
  const file = packFile(realDir, entries, fileName);
  if (file === null) throw fail('does not exist in the pack directory');
  let real: string;
  try {
    real = realpathSync(file);
  } catch (error) {
    throw isMissing(error) ? fail('does not exist in the pack directory') : unreadable(error);
  }
  if (path.dirname(real) !== realDir) throw fail('must not point outside the pack directory');
  let bytes: Buffer;
  try {
    const stat = statSync(real);
    if (!stat.isFile()) throw fail('is not a file');
    if (stat.size > COBRAND_LOGO_MAX_BYTES) {
      throw fail(`is ${stat.size} bytes; the limit is ${COBRAND_LOGO_MAX_BYTES} bytes`);
    }
    bytes = readFileSync(real);
  } catch (error) {
    throw error instanceof CoBrandConfigError ? error : unreadable(error);
  }
  if (bytes.length === 0) throw fail('is empty');
  if (bytes.length > COBRAND_LOGO_MAX_BYTES) {
    throw fail(`is ${bytes.length} bytes; the limit is ${COBRAND_LOGO_MAX_BYTES} bytes`);
  }
  const size = pngSize(bytes);
  if (!size) throw fail('is not a PNG file (its first bytes are not a PNG signature and header)');
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return { contentType: 'image/png', bytes, hash, ...size };
}

/**
 * Reads and validates a pack directory. Every problem, including a file this process may not read,
 * is thrown as a CoBrandConfigError that says what to fix.
 */
export function loadCoBrandPack(dir: string): CoBrand {
  const invalid = (problem: string) => new CoBrandConfigError(dir, problem);
  let realDir: string;
  try {
    realDir = realpathSync(path.resolve(dir));
  } catch (error) {
    throw invalid(
      isMissing(error)
        ? 'the directory does not exist'
        : `the directory cannot be opened (${errorCode(error)}); ${MAKE_READABLE}`,
    );
  }
  let entries: string[];
  try {
    entries = readdirSync(realDir);
  } catch (error) {
    throw invalid(
      errorCode(error) === 'ENOTDIR'
        ? 'not a directory'
        : `the directory cannot be listed (${errorCode(error)}); ${MAKE_READABLE}`,
    );
  }

  const file = packFile(realDir, entries, COBRAND_FILE);
  if (file === null) throw invalid(`${COBRAND_FILE} is missing`);
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch (error) {
    throw invalid(`${COBRAND_FILE} cannot be read (${errorCode(error)}); ${MAKE_READABLE}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw invalid(`${COBRAND_FILE} is not valid JSON (${error instanceof Error ? error.message : error})`);
  }
  const parsed = packSchema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`);
    throw invalid(`${COBRAND_FILE}: ${problems.join('; ')}`);
  }

  const logos: CoBrand['logos'] = {};
  const { onLight, onDark } = parsed.data.logo ?? {};
  if (onLight) logos['on-light'] = readLogo(dir, realDir, entries, 'onLight', onLight);
  if (onDark) logos['on-dark'] = readLogo(dir, realDir, entries, 'onDark', onDark);
  return { name: parsed.data.name, logos };
}

// One copy per process. Next.js bundles the start-up hook and the routes separately, so a module-level
// variable would be read twice; a global keyed by a registered symbol is shared by both. A failed load
// is kept too, so a broken pack is not read again on every request.
const CACHE = Symbol.for('tema.platform.cobrand');
interface CacheEntry {
  dir: string | undefined;
  brand: CoBrand | null;
  /** What loading the pack threw, if it failed. */
  error?: unknown;
  /** Whether coBrandForDisplay() has logged the failure. */
  reported?: boolean;
}
type Holder = { [CACHE]?: CacheEntry };

/**
 * The configured co-brand, or null when TEMA_COBRAND_DIR is unset. Loaded on first call; throws what
 * loading threw (a CoBrandConfigError) on this and every later call.
 */
export function coBrand(): CoBrand | null {
  const dir = env().TEMA_COBRAND_DIR;
  const holder = globalThis as Holder;
  let entry = holder[CACHE];
  if (!entry || entry.dir !== dir) {
    try {
      entry = { dir, brand: dir ? loadCoBrandPack(dir) : null };
    } catch (error) {
      entry = { dir, brand: null, error };
    }
    holder[CACHE] = entry;
  }
  if ('error' in entry) throw entry.error;
  return entry.brand;
}

/**
 * The co-brand for a page or the logo route. The start-up check (src/instrumentation.ts) stops the
 * server when the pack cannot be loaded, so this normally equals coBrand(). Should a process get here
 * without that check, a broken pack shows no co-brand instead of failing every page: the problem is
 * logged once at error level and null is returned. An invalid environment still throws.
 */
export function coBrandForDisplay(): CoBrand | null {
  try {
    return coBrand();
  } catch (error) {
    const entry = (globalThis as Holder)[CACHE];
    if (!entry || !('error' in entry) || entry.error !== error) throw error;
    if (!entry.reported) {
      entry.reported = true;
      logger.error(
        { component: 'web', err: error },
        'co-brand pack not loaded, so no co-brand is shown; fix TEMA_COBRAND_DIR and restart',
      );
    }
    return null;
  }
}

/** For tests only: forget the loaded pack after changing TEMA_COBRAND_DIR or the files. */
export function resetCoBrandForTests(): void {
  delete (globalThis as Holder)[CACHE];
}
