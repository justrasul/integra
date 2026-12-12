import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { FONT_FAMILIES, FONT_SUBSETS } from '../src/modules/i18n';
import { readUnicodeRanges } from '../src/modules/i18n/tooling/font-css';
import { accentText } from '../src/modules/i18n/tooling/pseudo';

// Proves that the self-hosted fonts render every letter the product needs, by reading the glyph
// map (cmap) of the very WOFF2 files fonts.css serves, and checking that the browser would download
// the right file: a character must fall in the unicode-range of a subset whose file has the glyph.
// Evidence and method: docs/research/fonts-coverage.md.

const ROOT = path.resolve(import.meta.dirname, '..');
const CSS_FILE = path.join(ROOT, 'src/modules/i18n/fonts.css');

const KAZAKH = 'ӘәҒғҚқҢңӨөҰұҮүҺһІі';
const RUSSIAN = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя';
const SYMBOLS = '₸№«»—–…’“”·€$%';
const PSEUDO = accentText('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz');

// --- WOFF2 → cmap (OpenType 'cmap' formats 4 and 12; W3C WOFF2 §4–5) ------------------------------

// Known table tags by index (WOFF2 §5.2); 'cvt ', 'CFF ' and 'SVG ' end in a space.
const KNOWN_TAGS = (
  'cmap|head|hhea|hmtx|maxp|name|OS/2|post|cvt |fpgm|glyf|loca|prep|CFF |VORG|EBDT|EBLC|gasp|' +
  'hdmx|kern|LTSH|PCLT|VDMX|vhea|vmtx|BASE|GDEF|GPOS|GSUB|EBSC|JSTF|MATH|CBDT|CBLC|COLR|CPAL|' +
  'SVG |sbix|acnt|avar|bdat|bloc|bsln|cvar|fdsc|feat|fmtx|fvar|gvar|hsty|just|lcar|mort|morx|' +
  'opbd|prop|trak|Zapf|Silf|Glat|Gloc|Feat|Sill'
).split('|');

function readBase128(buf: Buffer, cursor: { at: number }): number {
  let value = 0;
  for (let i = 0; i < 5; i++) {
    const byte = buf[cursor.at++] ?? 0;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return value >>> 0;
  }
  throw new Error('Invalid UIntBase128');
}

function cmapCodePoints(table: Buffer): Set<number> {
  const points = new Set<number>();
  const count = table.readUInt16BE(2);
  for (let i = 0; i < count; i++) {
    const platform = table.readUInt16BE(4 + i * 8);
    const encoding = table.readUInt16BE(6 + i * 8);
    const offset = table.readUInt32BE(8 + i * 8);
    const format = table.readUInt16BE(offset);
    if (format === 4 && (platform === 0 || (platform === 3 && encoding === 1))) {
      const segX2 = table.readUInt16BE(offset + 6);
      const ends = offset + 14;
      const starts = ends + segX2 + 2;
      const deltas = starts + segX2;
      const rangeOffsets = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = table.readUInt16BE(ends + s * 2);
        const start = table.readUInt16BE(starts + s * 2);
        const delta = table.readInt16BE(deltas + s * 2);
        const rangeOffset = table.readUInt16BE(rangeOffsets + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let glyph = 0;
          if (rangeOffset === 0) {
            glyph = (c + delta) & 0xffff;
          } else {
            glyph = table.readUInt16BE(rangeOffsets + s * 2 + rangeOffset + (c - start) * 2);
            if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph !== 0) points.add(c);
        }
      }
    } else if (format === 12) {
      const groups = table.readUInt32BE(offset + 12);
      for (let g = 0; g < groups; g++) {
        const start = table.readUInt32BE(offset + 16 + g * 12);
        const end = table.readUInt32BE(offset + 20 + g * 12);
        const glyph = table.readUInt32BE(offset + 24 + g * 12);
        for (let c = start; c <= end; c++) if (glyph + (c - start) !== 0) points.add(c);
      }
    }
  }
  return points;
}

function woff2CodePoints(file: string): Set<number> {
  const buf = readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'wOF2') throw new Error(`${file} is not WOFF2`);
  const numTables = buf.readUInt16BE(12);
  const compressedLength = buf.readUInt32BE(20);
  const cursor = { at: 48 };
  const tables: { tag: string; length: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = buf[cursor.at++] ?? 0;
    let tag = KNOWN_TAGS[flags & 0x3f] ?? '';
    if ((flags & 0x3f) === 63) {
      tag = buf.toString('ascii', cursor.at, cursor.at + 4);
      cursor.at += 4;
    }
    const version = (flags >> 6) & 3;
    let length = readBase128(buf, cursor);
    const transformed = tag === 'glyf' || tag === 'loca' ? version === 0 : version !== 0;
    if (transformed) length = readBase128(buf, cursor);
    tables.push({ tag, length });
  }
  const data = brotliDecompressSync(buf.subarray(cursor.at, cursor.at + compressedLength));
  let offset = 0;
  for (const table of tables) {
    if (table.tag === 'cmap') return cmapCodePoints(data.subarray(offset, offset + table.length));
    offset += table.length;
  }
  throw new Error(`${file} has no cmap table`);
}

// --- fonts.css -------------------------------------------------------------------------------------

interface FontFace {
  family: string;
  weight: number;
  url: string;
  file: string;
  subset: string;
  range: string;
}

function parseFontCss(): FontFace[] {
  const css = readFileSync(CSS_FILE, 'utf8');
  const faces: FontFace[] = [];
  for (const block of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const body = block[1] ?? '';
    const family = /font-family:\s*"([^"]+)"/.exec(body)?.[1] ?? '';
    const weight = Number(/font-weight:\s*(\d+)/.exec(body)?.[1]);
    const url = /url\("([^"]+)"\)/.exec(body)?.[1] ?? '';
    const range = (/unicode-range:\s*([^;]+);/.exec(body)?.[1] ?? '').replace(/\s+/g, ' ').trim();
    const subset = /-(latin-ext|latin|cyrillic-ext|cyrillic)-\d+-normal\.woff2$/.exec(url)?.[1] ?? '';
    faces.push({ family, weight, url, file: path.resolve(path.dirname(CSS_FILE), url), subset, range });
  }
  return faces;
}

function inRange(range: string, codePoint: number): boolean {
  return range.split(',').some((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, '').split('-');
    const start = Number.parseInt(from ?? '', 16);
    const end = to === undefined ? start : Number.parseInt(to, 16);
    return codePoint >= start && codePoint <= end;
  });
}

const faces = parseFontCss();
const glyphs = new Map<string, Set<number>>();
const glyphsOf = (file: string) => {
  let set = glyphs.get(file);
  if (!set) {
    set = woff2CodePoints(file);
    glyphs.set(file, set);
  }
  return set;
};

describe('self-hosted fonts', () => {
  it('declares exactly the four subsets for every family and weight', () => {
    const expected = FONT_FAMILIES.reduce((n, f) => n + f.weights.length * FONT_SUBSETS.length, 0);
    expect(faces).toHaveLength(expected);
    for (const font of FONT_FAMILIES) {
      for (const weight of font.weights) {
        const subsets = faces
          .filter((f) => f.family === font.family && f.weight === weight)
          .map((f) => f.subset);
        expect(subsets.sort(), `${font.family} ${weight}`).toEqual([...FONT_SUBSETS].sort());
      }
    }
  });

  it('points every rule at a file that exists, inside node_modules/@fontsource', () => {
    for (const face of faces) {
      expect(existsSync(face.file), face.url).toBe(true);
      expect(path.relative(ROOT, face.file).startsWith(path.join('node_modules', '@fontsource'))).toBe(true);
    }
  });

  it('uses each package’s own unicode-range per subset', () => {
    for (const font of FONT_FAMILIES) {
      const ranges = readUnicodeRanges(ROOT, font.packageName);
      for (const face of faces.filter((f) => f.family === font.family)) {
        expect(face.range.replace(/\s/g, '')).toBe((ranges[face.subset] ?? '').replace(/\s/g, ''));
      }
    }
  });

  it.each(FONT_FAMILIES.flatMap((font) => font.weights.map((weight) => [font.family, weight] as const)))(
    '%s %i renders Kazakh, Russian, ₸, typography and pseudo-locale letters',
    (family, weight) => {
      const own = faces.filter((f) => f.family === family && f.weight === weight);
      const missing: string[] = [];
      for (const ch of new Set([...KAZAKH, ...RUSSIAN, ...SYMBOLS, ...PSEUDO])) {
        const cp = ch.codePointAt(0) ?? 0;
        const served = own.some((face) => inRange(face.range, cp) && glyphsOf(face.file).has(cp));
        if (!served) missing.push(`${ch} U+${cp.toString(16).toUpperCase().padStart(4, '0')}`);
      }
      expect(missing).toEqual([]);
    },
  );

  it('finds Kazakh letters split across cyrillic and cyrillic-ext, and ₸ in latin-ext', () => {
    const face = (subset: string) =>
      faces.find((f) => f.family === 'IBM Plex Sans' && f.weight === 400 && f.subset === subset);
    const cyrillic = glyphsOf(face('cyrillic')?.file ?? '');
    const cyrillicExt = glyphsOf(face('cyrillic-ext')?.file ?? '');
    const latinExt = glyphsOf(face('latin-ext')?.file ?? '');
    expect(cyrillic.has(0x04b0)).toBe(true); // Ұ
    expect(cyrillic.has(0x0406)).toBe(true); // І
    expect(cyrillicExt.has(0x04d8)).toBe(true); // Ә
    expect(cyrillicExt.has(0x049a)).toBe(true); // Қ
    expect(latinExt.has(0x20b8)).toBe(true); // ₸
  });
});
