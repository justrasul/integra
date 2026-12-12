// Co-brand pack support for the prototype build: reads and checks a pack, and recolours text.
//
// A pack is a folder with cobrand.json and the parent brand's logos (README.md, "Co-brand pack").
// It lives outside tracked files (CLAUDE.md, rule 6). build.mjs reads it when TEMA_BRAND_DIR is set.

import fs from 'node:fs';
import path from 'node:path';

/** A problem with the brand pack itself. The build prints its message, without a stack trace. */
export class PackError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PackError';
  }
}

const MIME = {
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};
const PNG_SIGNATURE = '89504e470d0a1a0a';
const HEX6 = /^#[0-9a-f]{6}$/i;
const longHex = (h) => (h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h).toUpperCase();
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Reads the pack that `dirSetting` points at (absolute, or relative to `repoRoot`).
 * Returns null when `dirSetting` is empty. Throws PackError when the pack cannot be used.
 */
export function loadBrand(dirSetting, repoRoot) {
  if (!dirSetting) return null;
  const dir = path.resolve(repoRoot, dirSetting);
  if (!fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    throw new PackError(`TEMA_BRAND_DIR=${dirSetting}: ${dir} is not a folder`);
  }
  const where = path.join(dir, 'cobrand.json');
  const fail = (msg) => {
    throw new PackError(`${where}: ${msg}`);
  };
  const read = (file, what, encoding) => {
    try {
      return fs.readFileSync(file, encoding);
    } catch (err) {
      return fail(`cannot read ${what} (${err.code || err.message})`);
    }
  };

  let cfg;
  try {
    cfg = JSON.parse(read(where, 'the file', 'utf8'));
  } catch (err) {
    if (err instanceof PackError) throw err;
    fail(`not valid JSON (${err.message})`);
  }
  if (!isObject(cfg)) fail('must be a JSON object');
  if (typeof cfg.name !== 'string' || !cfg.name.trim()) fail('"name" must be a non-empty string');
  const proto = isObject(cfg.prototype) ? cfg.prototype : {};

  // A file named by the pack must sit in the pack folder itself.
  const packFile = (name, field) => {
    if (typeof name !== 'string' || !name || path.basename(name) !== name) {
      fail(`${field} must be a file name in the pack folder`);
    }
    return path.join(dir, name);
  };
  // prototype.logo may name lighter copies of the logos for the site; the app reads logo.
  const logo = (key) => {
    const own = proto.logo?.[key];
    const field = own ? `prototype.logo.${key}` : `logo.${key}`;
    const name = own || cfg.logo?.[key];
    const file = packFile(name, field);
    const mime = MIME[path.extname(file).toLowerCase()] || fail(`${field}: unsupported image type`);
    const data = read(file, `${field} "${name}"`);
    let size = null;
    if (mime === 'image/png') {
      // Intrinsic size from the PNG header keeps the layout stable while the image decodes.
      if (data.length < 24 || data.subarray(0, 8).toString('hex') !== PNG_SIGNATURE) {
        fail(`${field}: "${name}" is not a PNG file`);
      }
      size = { w: data.readUInt32BE(16), h: data.readUInt32BE(20) };
    }
    return { src: `data:${mime};base64,${data.toString('base64')}`, size };
  };

  const remap = {};
  if (proto.remap !== undefined && !isObject(proto.remap)) fail('prototype.remap must be an object');
  for (const [from, to] of Object.entries(proto.remap || {})) {
    const a = typeof from === 'string' ? longHex(from) : '';
    const b = typeof to === 'string' ? longHex(to) : '';
    if (!HEX6.test(a) || !HEX6.test(b)) {
      fail(`prototype.remap: "${from}": "${to}" is not a pair of #rgb or #rrggbb colours`);
    }
    remap[a] = b;
  }
  const book = proto.brandbook
    ? read(
        packFile(proto.brandbook, 'prototype.brandbook'),
        `prototype.brandbook "${proto.brandbook}"`,
        'utf8',
      )
    : null;
  return { name: cfg.name.trim(), onLight: logo('onLight'), onDark: logo('onDark'), remap, book };
}

/**
 * Colour remap over generated text: #rgb, #rgba, #rrggbb, #rrggbbaa and rgb()/rgba() with integer
 * channels, matched case-insensitively. Alpha and the original letter case are kept. HTML entities
 * (&#123;), longer hex-like words and fragment links such as #abc-x are left alone.
 * `remap` maps upper-case #RRGGBB keys to upper-case #RRGGBB values, as loadBrand returns them.
 */
export function recolour(text, remap) {
  if (!Object.keys(remap).length) return text;
  const toRgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const byRgb = new Map(Object.entries(remap).map(([a, b]) => [toRgb(a).join(','), toRgb(b)]));
  return text
    .replace(/(?<![&\w])#([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi, (m, h) => {
      const full = h.length <= 4 ? [...h].map((c) => c + c).join('') : h;
      const to = remap[`#${full.slice(0, 6).toUpperCase()}`];
      if (!to) return m;
      const res = to + full.slice(6).toUpperCase();
      return /[a-f]/.test(h) && h === h.toLowerCase() ? res.toLowerCase() : res;
    })
    .replace(
      /\b(rgba?\(\s*)(\d{1,3})(\s*,\s*|\s+)(\d{1,3})(\s*,\s*|\s+)(\d{1,3})(?=\s*[,/)])/gi,
      (m, fn, r, s1, g, s2, b) => {
        const to = byRgb.get(`${+r},${+g},${+b}`);
        return to ? `${fn}${to[0]}${s1}${to[1]}${s2}${to[2]}` : m;
      },
    );
}
