import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { env } from './env';

// Co-brand pack: "TEMA · Powered by <parent brand>" (docs/OWNER_DECISIONS.md, 2026-12-12).
//
// The parent brand's name and logo are deployment data (CLAUDE.md rule 6): they reach the app only
// through TEMA_COBRAND_DIR, a directory mounted read-only that holds
//
//   cobrand.json   { "name": "…", "logo": { "onLight": "<file>", "onDark": "<file>" }, "prototype": {…} }
//   <logo files>   PNG or SVG, at most 512 KB each
//
// The pack is read and validated once per process (at start-up, from src/instrumentation.ts), and
// an invalid pack stops the server with a message that says what to fix. Logo bytes are kept in
// memory: the logo route serves them from here and never touches the file system. Other keys of
// cobrand.json (for example "prototype", read by the clickable prototype) are ignored.

export const COBRAND_FILE = 'cobrand.json';
export const COBRAND_LOGO_MAX_BYTES = 512 * 1024;
export const COBRAND_NAME_MAX = 80;

/** The two logo variants: for light surfaces (dark logo) and for dark surfaces (light logo). */
export const LOGO_VARIANTS = ['on-light', 'on-dark'] as const;
export type LogoVariant = (typeof LOGO_VARIANTS)[number];

export type LogoContentType = 'image/png' | 'image/svg+xml';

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
// Control characters and explicit bidirectional controls (the interface isolates the name itself).
const FORBIDDEN_IN_NAME = /[\p{Cc}‪-‮⁦-⁩]/u;

const logoFile = z
  .string()
  .regex(FILE_NAME, 'must be a plain file name inside the pack directory (letters, digits, ".", "_", "-")')
  .refine((name) => /\.(png|svg)$/i.test(name), 'must end in .png or .svg');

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

// SVG is accepted only as a self-contained picture. A logo is shown through <img>, where scripts never
// run, and the route adds a Content-Security-Policy with `sandbox` for anyone opening the URL directly;
// refusing active content here as well keeps a careless export from ever reaching the browser.
const SVG_FORBIDDEN: readonly [RegExp, string][] = [
  [/<!DOCTYPE|<!ENTITY/i, 'a DOCTYPE or entity declaration'],
  [/<script\b/i, 'a <script> element'],
  [/<foreignObject\b/i, 'a <foreignObject> element'],
  [/\son[a-z]+\s*=/i, 'an event-handler attribute (on…=)'],
  [/javascript:/i, 'a javascript: URL'],
  [
    /\bhref\s*=\s*["']\s*(?!#|data:image\/)/i,
    'a link to another file (only #fragment and data:image are allowed)',
  ],
];

function svgNumber(value: string | undefined): number | null {
  const match = value?.trim().match(/^(\d+(?:\.\d+)?)(px)?$/);
  return match?.[1] ? Number(match[1]) : null;
}

function svgSize(bytes: Buffer): { size: { width: number; height: number } | null; problem?: string } {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { size: null, problem: 'is not UTF-8 text' };
  }
  // Optional byte-order mark, white space, XML declaration and comments, then the root <svg> element.
  const root = text.match(/^﻿?\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg\b([^>]*)>/);
  if (!root) return { size: null, problem: 'does not start with an <svg> element' };
  for (const [pattern, what] of SVG_FORBIDDEN) {
    if (pattern.test(text)) return { size: null, problem: `contains ${what}` };
  }
  const attributes = root[1] ?? '';
  const attr = (name: string) => attributes.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`))?.[1];
  const box = attr('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number);
  if (box && box.length === 4 && box.every(Number.isFinite) && (box[2] ?? 0) > 0 && (box[3] ?? 0) > 0) {
    return { size: { width: box[2] as number, height: box[3] as number } };
  }
  const width = svgNumber(attr('width'));
  const height = svgNumber(attr('height'));
  if (width && height) return { size: { width, height } };
  return { size: null, problem: 'needs a viewBox (or width and height in pixels) on the <svg> element' };
}

/**
 * Path of a file in the pack, or null when the directory has no entry of that name. The name is
 * looked up in the directory listing on purpose: the bundler's file tracer resolves a constant such
 * as `path.join(dir, 'cobrand.json')`, even through a helper, to every cobrand.json in the
 * repository and would copy a local git-ignored pack (deployment data) into the standalone build.
 */
function packFile(realDir: string, name: string): string | null {
  const entry = readdirSync(realDir).find((candidate) => candidate === name);
  return entry === undefined ? null : path.join(realDir, entry);
}

function readLogo(dir: string, realDir: string, field: string, fileName: string): CoBrandLogo {
  const fail = (problem: string) => new CoBrandConfigError(dir, `logo.${field} "${fileName}" ${problem}`);
  const file = packFile(realDir, fileName);
  let real: string;
  try {
    if (file === null) throw new Error('missing');
    real = realpathSync(file);
  } catch {
    throw fail('does not exist in the pack directory');
  }
  if (path.dirname(real) !== realDir) throw fail('must not point outside the pack directory');
  const stat = statSync(real);
  if (!stat.isFile()) throw fail('is not a file');
  if (stat.size === 0) throw fail('is empty');
  if (stat.size > COBRAND_LOGO_MAX_BYTES) {
    throw fail(`is ${stat.size} bytes; the limit is ${COBRAND_LOGO_MAX_BYTES} bytes`);
  }
  const bytes = readFileSync(real);
  let contentType: LogoContentType;
  let size: { width: number; height: number } | null;
  if (/\.png$/i.test(fileName)) {
    contentType = 'image/png';
    size = pngSize(bytes);
    if (!size) throw fail('is not a PNG file (its first bytes are not a PNG signature and header)');
  } else {
    contentType = 'image/svg+xml';
    const svg = svgSize(bytes);
    if (!svg.size) throw fail(`is not an acceptable SVG file: it ${svg.problem}`);
    size = svg.size;
  }
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  return { contentType, bytes, hash, ...size };
}

/** Reads and validates a pack directory. Throws CoBrandConfigError with what to fix. */
export function loadCoBrandPack(dir: string): CoBrand {
  let realDir: string;
  try {
    realDir = realpathSync(path.resolve(dir));
  } catch {
    throw new CoBrandConfigError(dir, 'the directory does not exist');
  }
  if (!statSync(realDir).isDirectory()) throw new CoBrandConfigError(dir, 'not a directory');

  let raw: string;
  try {
    const file = packFile(realDir, COBRAND_FILE);
    if (file === null) throw new Error('missing');
    raw = readFileSync(file, 'utf8');
  } catch {
    throw new CoBrandConfigError(dir, `${COBRAND_FILE} is missing or unreadable`);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (error) {
    throw new CoBrandConfigError(
      dir,
      `${COBRAND_FILE} is not valid JSON (${error instanceof Error ? error.message : error})`,
    );
  }
  const parsed = packSchema.safeParse(json);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`);
    throw new CoBrandConfigError(dir, `${COBRAND_FILE}: ${problems.join('; ')}`);
  }

  const logos: CoBrand['logos'] = {};
  const { onLight, onDark } = parsed.data.logo ?? {};
  if (onLight) logos['on-light'] = readLogo(dir, realDir, 'onLight', onLight);
  if (onDark) logos['on-dark'] = readLogo(dir, realDir, 'onDark', onDark);
  return { name: parsed.data.name, logos };
}

// One copy per process. Next.js bundles the start-up hook and the routes separately, so a module-level
// variable would be read twice; a global keyed by a registered symbol is shared by both.
const CACHE = Symbol.for('tema.platform.cobrand');
interface CacheEntry {
  dir: string | undefined;
  brand: CoBrand | null;
}
type Holder = { [CACHE]?: CacheEntry };

/** The configured co-brand, or null when TEMA_COBRAND_DIR is unset. Validated on first call. */
export function coBrand(): CoBrand | null {
  const dir = env().TEMA_COBRAND_DIR;
  const holder = globalThis as Holder;
  const cached = holder[CACHE];
  if (cached && cached.dir === dir) return cached.brand;
  const brand = dir ? loadCoBrandPack(dir) : null;
  holder[CACHE] = { dir, brand };
  return brand;
}

/** For tests only: forget the loaded pack after changing TEMA_COBRAND_DIR or the files. */
export function resetCoBrandForTests(): void {
  delete (globalThis as Holder)[CACHE];
}
